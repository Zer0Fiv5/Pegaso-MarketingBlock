// ==UserScript==
// @name         Pegaso - Marketing Block
// @namespace    https://lms.pegaso.multiversity.click/
// @version      1.7.2
// @description  Hides marketing UI elements, closes known popups, removes the cookie banner, hides the "Per Te" section, cleans upsell course cards, and enriches exam-online result cards on UniPegaso / Multiversity pages.
// @author       Zer0Fiv5
// @license      MIT
// @match        https://*.unipegaso.it/*
// @match        https://*.multiversity.click/*
// @grant        none
// @homepageURL  https://github.com/Zer0Fiv5/Pegaso-MarketingBlock
// @supportURL   https://github.com/Zer0Fiv5/Pegaso-MarketingBlock/issues
// @downloadURL  https://raw.githubusercontent.com/Zer0Fiv5/Pegaso-MarketingBlock/main/pegaso-marketing-block.user.js
// @updateURL    https://raw.githubusercontent.com/Zer0Fiv5/Pegaso-MarketingBlock/main/pegaso-marketing-block.user.js
// @run-at       document-start
// ==/UserScript==

(() => {
  "use strict";

  // CONFIG
  // Toggle individual cleanup actions here.
  const CONFIG = {
    // Close known marketing popups automatically.
    closeMarketingPopup: true,
    // Hide the cookie banner at the bottom of the page.
    hideCookieBanner: true,
    // Hide the "Per Te" recommendation carousel.
    hidePerTeSection: true,
    // Hide the "Pianificazione esami" promo block.
    hideExamPlanningSection: true,
    // Clean upsell cards shown in course tabs.
    disableUpsellCourseBanners: true,
    // Hide the "COMUNICAZIONE IMPORTANTE" block on exam-online.
    hideImportantCommunication: false,
    // Hide the "Registrazione dell'ambiente" popup on exam-online.
    hideEnvironmentRegistrationPopup: false,
    // Hide social media links in the bottom footer.
    hideFooterSocialLinks: true,
    // Add Ticket button next to Help in the top header.
    addHeaderTicketButton: true,
    // Add Contatti phone icon next to Help in the top header.
    addHeaderContattiButton: true,
    // Add richer statuses and colors to exam result cards on exam-online.
    enhanceExamResultCards: true,
  };

  const HEADER_TICKET_ATTR = "data-pegaso-header-ticket";
  const HEADER_CONTATTI_ATTR = "data-pegaso-header-contatti";
  const EXAM_RESULTS_ENDPOINT = "/student/exam-online/exams-list-done";
  const EXAM_RESULTS_ABSOLUTE_URL = `https://lms-api.prod.pegaso.multiversity.click${EXAM_RESULTS_ENDPOINT}`;
  const LOG_PREFIX = "[Pegaso-MarketingBlock]";

  const STYLE_ID = "pegaso-clean-ui-style";
  const HIDDEN_CLASS = "pegaso-hidden-by-userscript";
  const DISABLED_CARD_CLASS = "pegaso-disabled-click-card";
  const CLEAN_UPSELL_CARD_CLASS = "pegaso-clean-upsell-card";
  const CLEAN_UPSELL_CONTENT_CLASS = "pegaso-clean-upsell-content";
  const EXAM_BADGE_CLASS = "pegaso-exam-badge";
  const EXAM_BADGE_LABEL_CLASS = "pegaso-exam-badge-label";
  const EXAM_INLINE_STATUS_CLASS = "pegaso-exam-inline-status";

  const ORIGINAL_FETCH = typeof window.fetch === "function" ? window.fetch.bind(window) : null;

  const examDataState = {
    exams: [],
    fetchInFlight: null,
    lastFetchAt: 0,
    refreshScheduled: false,
    hooksInstalled: false,
    xhrWrapped: false,
  };

  // Normalizza testo per confronto
  function normalizeText(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function toText(value) {
    return value == null ? "" : String(value).trim();
  }

  // Verifica visibilita elemento
  function isVisible(element) {
    if (!element) return false;

    const style = window.getComputedStyle(element);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0" &&
      element.offsetParent !== null
    );
  }

  function isExamOnlinePage() {
    return window.location.pathname === "/exam-online";
  }

  function isExamResultsUrl(url) {
    if (!url) return false;

    try {
      return new URL(String(url), window.location.href).pathname === EXAM_RESULTS_ENDPOINT;
    } catch (_error) {
      return String(url).includes(EXAM_RESULTS_ENDPOINT);
    }
  }

  function getRequestUrl(input) {
    if (typeof input === "string") return input;
    if (input && typeof input.url === "string") return input.url;
    return "";
  }

  function formatExamDate(dateValue) {
    if (!dateValue) return "";

    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return "";

    return new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date);
  }

  function logInfo(message, extra) {
    if (typeof extra === "undefined") {
      console.info(LOG_PREFIX, message);
      return;
    }

    console.info(LOG_PREFIX, message, extra);
  }

  function getBrowserAuthToken() {
    const storages = [window.localStorage, window.sessionStorage];

    for (const storage of storages) {
      if (!storage) continue;

      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key) continue;

        const normalizedKey = normalizeText(key);
        if (
          !normalizedKey.includes("token") &&
          !normalizedKey.includes("auth") &&
          !normalizedKey.includes("access")
        ) {
          continue;
        }

        const rawValue = storage.getItem(key);
        if (!rawValue) continue;

        try {
          const parsed = JSON.parse(rawValue);

          if (typeof parsed === "string" && parsed.split(".").length >= 3) {
            return parsed;
          }

          if (parsed && typeof parsed === "object") {
            for (const candidateKey of ["token", "accessToken", "access_token", "jwt"]) {
              const candidateValue = parsed[candidateKey];
              if (typeof candidateValue === "string" && candidateValue.split(".").length >= 3) {
                return candidateValue;
              }
            }
          }
        } catch (_error) {
          if (rawValue.split(".").length >= 3) {
            return rawValue;
          }
        }
      }
    }

    return "";
  }

  // Aggiunge stili globali
  function addGlobalStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      [data-modal-hide="popup-modal"] {
        pointer-events: auto !important;
      }

      .${HIDDEN_CLASS} {
        display: none !important;
      }

      .${DISABLED_CARD_CLASS},
      .${DISABLED_CARD_CLASS} * {
        cursor: default !important;
      }

      .${DISABLED_CARD_CLASS} {
        pointer-events: auto !important;
      }

      .${CLEAN_UPSELL_CARD_CLASS} {
        cursor: default !important;
      }

      .${CLEAN_UPSELL_CARD_CLASS} * {
        cursor: default !important;
      }

      .${CLEAN_UPSELL_CARD_CLASS} .btn-plus-container,
      .${CLEAN_UPSELL_CARD_CLASS} .${CLEAN_UPSELL_CONTENT_CLASS} {
        display: none !important;
      }

      .${CLEAN_UPSELL_CARD_CLASS} img[src*="plus-square"] {
        display: none !important;
      }

      nav.w-24 a[data-pegaso-appelli-link="1"] > span {
        display: none;
      }

      .${EXAM_BADGE_CLASS} {
        border: 1px solid transparent !important;
        transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
      }

      .${EXAM_BADGE_CLASS},
      .${EXAM_BADGE_CLASS} * {
        color: inherit !important;
      }

      .${EXAM_BADGE_CLASS}[data-tone="success"] {
        background: #dcfce7 !important;
        border-color: #86efac !important;
        color: #166534 !important;
      }

      .${EXAM_BADGE_CLASS}[data-tone="warning"] {
        background: #fef3c7 !important;
        border-color: #fcd34d !important;
        color: #92400e !important;
      }

      .${EXAM_BADGE_CLASS}[data-tone="info"] {
        background: #dbeafe !important;
        border-color: #93c5fd !important;
        color: #1d4ed8 !important;
      }

      .${EXAM_BADGE_CLASS}[data-tone="neutral"] {
        background: #e2e8f0 !important;
        border-color: #cbd5e1 !important;
        color: #334155 !important;
      }

      .${EXAM_BADGE_CLASS}[data-tone="danger"] {
        background: #fee2e2 !important;
        border-color: #fca5a5 !important;
        color: #b91c1c !important;
      }

      .${EXAM_BADGE_LABEL_CLASS} {
        display: block !important;
        margin-top: 0.25rem !important;
        font-size: 0.68rem !important;
        line-height: 1.15 !important;
        font-weight: 700 !important;
        text-align: center !important;
        text-wrap: balance;
      }

      .${EXAM_INLINE_STATUS_CLASS} {
        margin-top: 0.3rem;
        color: #475569;
        font-size: 0.88rem;
        line-height: 1.35;
      }

      .${EXAM_INLINE_STATUS_CLASS} strong {
        color: #334155;
        font-weight: 700;
      }
    `;

    (document.head || document.documentElement).appendChild(style);
  }

  function scheduleExamResultRefresh() {
    if (examDataState.refreshScheduled) return;

    examDataState.refreshScheduled = true;

    requestAnimationFrame(() => {
      examDataState.refreshScheduled = false;
      enhanceExamResultCards();
    });
  }

  function storeExamResults(payload) {
    if (!payload || !Array.isArray(payload.data)) return;

    examDataState.exams = payload.data.slice();
    examDataState.lastFetchAt = Date.now();
    logInfo(`Exam results loaded: ${examDataState.exams.length}`);
    scheduleExamResultRefresh();
  }

  function observeExamResultResponse(url, response) {
    if (!response || !isExamResultsUrl(url) || typeof response.clone !== "function") return;

    response
      .clone()
      .json()
      .then((payload) => storeExamResults(payload))
      .catch(() => {});
  }

  function installExamResultObservers() {
    if (examDataState.hooksInstalled) return;
    examDataState.hooksInstalled = true;

    if (typeof window.fetch === "function") {
      const currentFetch = window.fetch.bind(window);

      window.fetch = async (...args) => {
        const response = await currentFetch(...args);
        observeExamResultResponse(getRequestUrl(args[0]), response);
        return response;
      };
    }

    if (examDataState.xhrWrapped || typeof XMLHttpRequest === "undefined") return;
    examDataState.xhrWrapped = true;

    const originalOpen = XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.addEventListener(
        "load",
        () => {
          if (!isExamResultsUrl(url)) return;

          try {
            storeExamResults(JSON.parse(this.responseText));
          } catch (_error) {}
        },
        { once: true }
      );

      return originalOpen.call(this, method, url, ...rest);
    };
  }

  async function ensureExamResultsLoaded() {
    if (!CONFIG.enhanceExamResultCards || !isExamOnlinePage() || !ORIGINAL_FETCH) return;
    if (examDataState.fetchInFlight) return examDataState.fetchInFlight;

    const now = Date.now();
    const hasFreshData =
      examDataState.exams.length > 0 && now - examDataState.lastFetchAt < 30_000;

    if (hasFreshData) return null;

    const authToken = getBrowserAuthToken();
    const requestHeaders = {
      Accept: "application/json, text/plain, */*",
    };

    if (authToken) {
      requestHeaders.Authorization = `Bearer ${authToken}`;
    }

    const requestUrls = [EXAM_RESULTS_ENDPOINT, EXAM_RESULTS_ABSOLUTE_URL];

    examDataState.fetchInFlight = (async () => {
      for (const requestUrl of requestUrls) {
        try {
          const response = await ORIGINAL_FETCH(requestUrl, {
            credentials: "include",
            headers: requestHeaders,
          });

          if (!response.ok) {
            logInfo(`Exam results request failed: ${response.status} ${requestUrl}`);
            continue;
          }

          const payload = await response.json();
          storeExamResults(payload);
          return payload;
        } catch (_error) {
          logInfo(`Exam results request error: ${requestUrl}`);
        }
      }

      return null;
    })().finally(() => {
      examDataState.fetchInFlight = null;
    });

    return examDataState.fetchInFlight;
  }

  function getExamDisplayState(exam) {
    const result = toText(exam?.result);
    const commission = toText(exam?.commission);
    const normalizedResult = normalizeText(result);
    const normalizedCommission = normalizeText(commission);

    if (normalizedResult === "caricato-promosso") {
      return {
        key: "passed_uploaded",
        tone: "success",
        badgeLabel: "Esito caricato",
      };
    }

    if (normalizedResult === "daverbalizzare-promosso") {
      return {
        key: "passed_to_be_recorded",
        tone: "warning",
        badgeLabel: "Da verbalizzare",
      };
    }

    if (normalizedCommission === "accettato" && !result) {
      return {
        key: "accepted_pending_result",
        tone: "info",
        badgeLabel: "Accettato",
      };
    }

    if (normalizedCommission === "in attesa" && !result) {
      return {
        key: "waiting_commission",
        tone: "neutral",
        badgeLabel: "In attesa",
      };
    }

    if (result) {
      return {
        key: "generic_result",
        tone: "info",
        badgeLabel: "Stato aggiornato",
      };
    }

    return {
      key: "fallback",
      tone: "neutral",
      badgeLabel: "Da verificare",
    };
  }

  // Nasconde elemento DOM
  function hideElement(element) {
    if (!element) return;
    element.classList.add(HIDDEN_CLASS);
  }

  // Blocca click su elemento
  function blockClick(element) {
    if (!element || element.dataset.pegasoClickBlocked === "1") return;

    element.dataset.pegasoClickBlocked = "1";
    element.classList.add(DISABLED_CARD_CLASS);
    element.setAttribute("aria-disabled", "true");
    element.setAttribute("tabindex", "-1");
    element.classList.remove("cursor-pointer");

    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      return false;
    };

    const options = {
      capture: true,
      passive: false,
    };

    element.addEventListener("click", stop, options);
    element.addEventListener("dblclick", stop, options);
    element.addEventListener("mousedown", stop, options);
    element.addEventListener("mouseup", stop, options);
    element.addEventListener("pointerdown", stop, options);
    element.addEventListener("pointerup", stop, options);
    element.addEventListener("touchstart", stop, options);
    element.addEventListener("touchend", stop, options);

    element.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" || event.key === " ") {
          stop(event);
        }
      },
      options
    );

    element.querySelectorAll("a, button, [role='button'], [tabindex]").forEach((child) => {
      child.setAttribute("aria-disabled", "true");
      child.setAttribute("tabindex", "-1");
    });
  }

  // Chiude pop-up marketing
  function closeMarketingPopup() {
    const buttons = document.querySelectorAll('button[data-modal-hide="popup-modal"]');

    for (const button of buttons) {
      if (!isVisible(button)) continue;

      const modal =
        button.closest('[role="dialog"]') ||
        button.closest(".fixed") ||
        button.closest(".absolute") ||
        button.parentElement;

      if (modal && !modal.classList.contains("invisible")) {
        button.click();
      }
    }
  }

  // Nasconde icone/link social nel footer
  function hideFooterSocialLinks() {
    const icons = document.querySelectorAll(
      'img[src*="/assets/facebook-"], img[src*="/assets/linkedin-"], img[src*="/assets/twitter-"], img[src*="/assets/youtube-"], img[src*="/assets/instagram-"]'
    );

    for (const icon of icons) {
      hideElement(icon);
    }
  }

  // Rimuove banner cookie
  function hideCookieBanner() {
    const cookieLink = document.querySelector(
      'a[href="https://www.unipegaso.it/website/politica-dei-cookie"]'
    );

    if (!cookieLink) return;

    const banner =
      cookieLink.closest("div.fixed.inset-x-0.bottom-0.bg-platform-secondary") ||
      cookieLink.closest("div.fixed") ||
      cookieLink.closest("section") ||
      cookieLink.parentElement;

    if (!banner) return;

    hideElement(banner);

    const wrapper = banner.parentElement;
    if (wrapper && wrapper.children.length === 1) {
      hideElement(wrapper);
    }
  }

  // Nasconde sezione Per Te
  function hidePerTeSection() {
    const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");

    for (const heading of headings) {
      if (normalizeText(heading.textContent) !== "per te") continue;

      const directContainer = heading.parentElement;

      if (directContainer && directContainer.querySelector(".vueperslides")) {
        hideElement(directContainer);
        continue;
      }

      const nextElement = heading.nextElementSibling;
      if (nextElement && nextElement.classList.contains("vueperslides")) {
        hideElement(heading);
        hideElement(nextElement);

        const parent = heading.parentElement;
        if (parent && parent.children.length <= 2) {
          hideElement(parent);
        }
        continue;
      }

      let current = heading.parentElement;
      for (let depth = 0; depth < 4 && current; depth += 1) {
        if (current.querySelector(".vueperslides")) {
          hideElement(current);
          break;
        }
        current = current.parentElement;
      }
    }
  }

  // Nasconde il blocco Pianificazione esami
  function hideExamPlanningSection() {
    const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");

    for (const heading of headings) {
      if (normalizeText(heading.textContent) !== "pianificazione esami") continue;

      let current = heading;
      let target = null;

      for (let depth = 0; depth < 6 && current; depth += 1) {
        current = current.parentElement;
        if (!current) break;

        const normalizedText = normalizeText(current.textContent);
        const hasPlanningButton = [...current.querySelectorAll("button")].some(
          (button) => normalizeText(button.textContent) === "crea pianificazione"
        );

        if (normalizedText.includes("ai-powered") || hasPlanningButton) {
          target = current;
          break;
        }
      }

      hideElement(target || heading.parentElement || heading);
    }
  }

  // Nasconde il blocco "COMUNICAZIONE IMPORTANTE" nella pagina esami
  function hideImportantCommunication() {
    const candidates = document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div, span, strong");

    for (const candidate of candidates) {
      if (normalizeText(candidate.textContent) !== "comunicazione importante") continue;

      let target = candidate;
      let current = candidate;

      for (let depth = 0; depth < 6 && current; depth += 1) {
        current = current.parentElement;
        if (!current) break;

        const className = String(current.className || "");
        const text = normalizeText(current.textContent);
        const isWalkmeBlock =
          className.includes("walkme-shoutout-") ||
          className.includes("walkme-to-remove") ||
          className.includes("wm-visual-design-full-flex-canvas");

        if (isWalkmeBlock || text.includes("banner di presenza")) {
          target = current;
          break;
        }
      }

      hideElement(target);
    }
  }

  // Nasconde il popup "Registrazione dell'ambiente"
  function hideEnvironmentRegistrationPopup() {
    const dialogs = document.querySelectorAll('[role="dialog"], dialog');

    for (const dialog of dialogs) {
      const text = normalizeText(dialog.textContent);

      if (
        !text.includes("registrazione dell'ambiente") &&
        !text.includes("nuova procedura per la prova online")
      ) {
        continue;
      }

      const target =
        dialog.closest(".fixed.inset-0") ||
        dialog.closest(".fixed") ||
        dialog;

      hideElement(target);
    }
  }

  function findDetailToggle(card) {
    return [...card.querySelectorAll("a, button, span")]
      .find((element) => {
        const text = normalizeText(element.textContent);
        return text === "mostra dettagli" || text === "nascondi dettagli";
      }) || null;
  }

  function findExamCardFromToggle(toggle) {
    let current = toggle;

    while (current && current !== document.body) {
      const text = normalizeText(current.textContent);
      const rawText = String(current.textContent || "");
      const hasDate = /\b\d{2}\/\d{2}\/\d{4}\b/.test(rawText);
      const hasCfu = text.includes("cfu");

      if (hasDate && hasCfu) {
        return current;
      }

      current = current.parentElement;
    }

    return null;
  }

  function getExamCards() {
    const toggles = [...document.querySelectorAll("a, button, span")].filter((element) => {
      const text = normalizeText(element.textContent);
      return text === "mostra dettagli" || text === "nascondi dettagli";
    });

    const seen = new Set();
    const cards = [];

    for (const toggle of toggles) {
      const card = findExamCardFromToggle(toggle);
      if (!card || seen.has(card)) continue;

      seen.add(card);
      cards.push(card);
    }

    return cards;
  }

  function findMatchingExam(card, cardIndex) {
    const cardText = normalizeText(card.textContent);
    let bestMatch = null;
    let bestScore = 0;

    for (const exam of examDataState.exams) {
      let score = 0;
      const dateText = normalizeText(formatExamDate(exam.date_exam));

      if (cardText.includes(normalizeText(exam.course_code))) score += 4;
      if (cardText.includes(normalizeText(exam.title_exam))) score += 4;
      if (dateText && cardText.includes(dateText)) score += 3;
      if (cardText.includes(normalizeText(exam.title_module))) score += 1;

      if (score > bestScore) {
        bestScore = score;
        bestMatch = exam;
      }
    }

    if (bestScore >= 7) {
      return bestMatch;
    }

    return examDataState.exams[cardIndex] || null;
  }

  function findVoteBadge(card, exam) {
    const voteText = normalizeText(toText(exam?.vote));
    if (!voteText) return null;

    const valueNodes = [...card.querySelectorAll("div, span, p, strong, h1, h2, h3, h4, h5, h6")]
      .filter((element) => normalizeText(element.textContent) === voteText);

    for (const node of valueNodes) {
      let current = node;

      for (let depth = 0; depth < 4 && current; depth += 1) {
        current = current.parentElement;
        if (!current || current === card) break;

        const text = normalizeText(current.textContent);
        if (text.includes("cfu")) break;

        const className = String(current.className || "");
        if (className.includes("rounded") || current.children.length >= 2) {
          return current;
        }
      }
    }

    return null;
  }

  function findBadgeLabelElement(badge, voteText) {
    const candidates = [...badge.querySelectorAll("div, span, p, strong")]
      .filter((element) => {
        const text = normalizeText(element.textContent);
        return (
          text &&
          text !== normalizeText(voteText) &&
          !text.includes("cfu") &&
          !element.querySelector("div, span, p, strong")
        );
      });

    return candidates[0] || null;
  }

  function applyExamBadgeState(card, exam, state) {
    const badge = findVoteBadge(card, exam);
    if (!badge) return;

    badge.classList.add(EXAM_BADGE_CLASS);
    badge.dataset.tone = state.tone;

    const labelElement = findBadgeLabelElement(badge, toText(exam.vote));

    if (labelElement) {
      labelElement.classList.add(EXAM_BADGE_LABEL_CLASS);
      labelElement.textContent = state.badgeLabel;
      return;
    }

    let fallbackLabel = badge.querySelector(`.${EXAM_BADGE_LABEL_CLASS}`);
    if (!fallbackLabel) {
      fallbackLabel = document.createElement("div");
      fallbackLabel.className = EXAM_BADGE_LABEL_CLASS;
      badge.appendChild(fallbackLabel);
    }

    fallbackLabel.textContent = state.badgeLabel;
  }

  function getLeafTextElements(card) {
    return [...card.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div, span, strong")]
      .filter((element) => {
        const text = normalizeText(element.textContent);
        if (!text) return false;
        return !element.querySelector("h1, h2, h3, h4, h5, h6, p, div, span, strong");
      });
  }

  function findCourseTitleElement(card, exam) {
    const leafElements = getLeafTextElements(card);
    const titleText = normalizeText(toText(exam?.title_exam));

    if (titleText) {
      const exactMatch = leafElements.find((element) => normalizeText(element.textContent) === titleText);
      if (exactMatch) return exactMatch;
    }

    const dateElementIndex = leafElements.findIndex((element) =>
      /\b\d{2}\/\d{2}\/\d{4}\b/.test(String(element.textContent || ""))
    );

    if (dateElementIndex > 0) {
      return leafElements[dateElementIndex - 1];
    }

    return null;
  }

  function upsertInlineExamStatus(card, exam) {
    const titleElement = findCourseTitleElement(card, exam);
    if (!titleElement) return;

    let inlineStatus = card.querySelector(`.${EXAM_INLINE_STATUS_CLASS}`);
    if (!inlineStatus) {
      inlineStatus = document.createElement("div");
      inlineStatus.className = EXAM_INLINE_STATUS_CLASS;
      titleElement.insertAdjacentElement("afterend", inlineStatus);
    }

    const commission = toText(exam?.commission) || "-";
    const result = toText(exam?.result) || "-";

    const commissionLabel = document.createElement("strong");
    commissionLabel.textContent = "Commission:";

    const commissionText = document.createTextNode(` ${commission} `);

    const resultLabel = document.createElement("strong");
    resultLabel.textContent = "Result:";

    const resultText = document.createTextNode(` ${result}`);

    inlineStatus.replaceChildren(commissionLabel, commissionText, resultLabel, resultText);
  }

  function enhanceExamResultCards() {
    if (!CONFIG.enhanceExamResultCards || !isExamOnlinePage()) {
      return;
    }

    const cards = getExamCards();

    cards.forEach((card, index) => {
      const exam = findMatchingExam(card, index);
      if (exam) {
        const state = getExamDisplayState(exam);
        applyExamBadgeState(card, exam, state);
      }

      upsertInlineExamStatus(card, exam);
    });
  }

  // Aggiunge il collegamento "Appelli" nel menu laterale sinistro con stesso comportamento/stile nativo
  function addAppelliSidebarLink() {
    const sidebar = document.getElementById("scrollableDiv");
    if (!sidebar) return;

    let link =
      sidebar.querySelector('[data-pegaso-appelli-link="1"]') ||
      sidebar.querySelector('a[href="/appelli"]');

    if (!link) {
      const referenceLink =
        sidebar.querySelector('a[href="/exam-online"]') ||
        sidebar.querySelector('a[href="/video-conference"]') ||
        sidebar.querySelector("a");

      if (!referenceLink) return;

      link = document.createElement("a");
      link.href = "/appelli";
      link.className = "flex items-center nav-item px-9 mb-6 h-7 hover:text-platform-primary";
      link.dataset.pegasoAppelliLink = "1";
      link.title = "Appelli";
      link.setAttribute("aria-label", "Appelli");

      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("class", "h-5 w-5 shrink-0");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("fill", "none");
      icon.setAttribute("stroke", "currentColor");
      icon.setAttribute("stroke-width", "1.7");
      icon.setAttribute("stroke-linecap", "round");
      icon.setAttribute("stroke-linejoin", "round");
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML =
        '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>';

      const label = document.createElement("span");
      label.className = "block font-medium flex-1 truncate ml-4";
      label.textContent = "Appelli";

      link.appendChild(icon);
      link.appendChild(label);
      referenceLink.insertAdjacentElement("afterend", link);
    }

    const isActive = window.location.pathname === "/appelli" || window.location.pathname.startsWith("/appelli/");
    link.classList.toggle("nav-item-filled", isActive);
    link.classList.toggle("text-platform-primary", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  function createHeaderIconLink(href, attrName, title, svgMarkup, labelText) {
    const link = document.createElement("a");
    link.href = href;
    link.setAttribute(attrName, "1");
    link.title = title;
    link.setAttribute("aria-label", title);

    const wrapper = document.createElement("div");
    wrapper.className = labelText ? "flex gap-2 ml-4 items-center" : "flex ml-4 items-center";
    wrapper.innerHTML = svgMarkup;

    if (labelText) {
      const text = document.createElement("div");
      text.className = "font-medium";
      text.textContent = labelText;
      wrapper.appendChild(text);
    }

    link.appendChild(wrapper);
    return link;
  }

  // Aggiunge i pulsanti Ticket e Contatti di fianco a Help nella topbar
  function addHeaderSupportButtons() {
    const helpLink = document.querySelector('a[href="/help"]');
    if (!helpLink || !helpLink.parentElement) return;

    const container = helpLink.parentElement;
    let anchor = helpLink;

    if (CONFIG.addHeaderTicketButton) {
      let ticketLink = container.querySelector(`[${HEADER_TICKET_ATTR}="1"]`);
      if (!ticketLink) {
        ticketLink = createHeaderIconLink(
          "/ticket",
          HEADER_TICKET_ATTR,
          "Ticketing",
          '<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1.5a1.5 1.5 0 0 0 0 3V15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1.5a1.5 1.5 0 0 0 0-3V9Z"/><path d="M9 7v10" stroke-dasharray="2 2"/></svg>',
          "Ticket"
        );
        anchor.insertAdjacentElement("afterend", ticketLink);
      }
      anchor = ticketLink;
    }

    if (CONFIG.addHeaderContattiButton && !container.querySelector(`[${HEADER_CONTATTI_ATTR}="1"]`)) {
      const contattiLink = createHeaderIconLink(
        "/contatti",
        HEADER_CONTATTI_ATTR,
        "Contatti",
        '<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>',
        ""
      );
      anchor.insertAdjacentElement("afterend", contattiLink);
    }
  }

  const UPSELL_TEXT_PATTERNS = [
    "accresci le tue competenze",
    "accedendo a più corsi",
    "accedendo a piu corsi",
  ];

  function isUpsellText(text) {
    const normalized = normalizeText(text);
    return UPSELL_TEXT_PATTERNS.some((pattern) => normalized.includes(pattern));
  }

  function hasUpsellMarkers(card) {
    return !!card.querySelector(
      ".btn-plus-container, img[src*='plus-square'], a[href*='/all-inclusive']"
    );
  }

  function isLikelyUpsellCard(card) {
    if (!card) return false;

    const text = normalizeText(card.textContent);
    return hasUpsellMarkers(card) || isUpsellText(text);
  }

  // Una card upsell vera contiene solo il pulsante "+" (o al massimo un link
  // verso /all-inclusive). Se dentro il presunto card ci sono altri link o
  // pulsanti reali (es. "Riprendi a studiare"), il nodo e' un contenitore
  // piu' grande (es. la griglia principale della homepage) e non va bloccato:
  // bloccare click/mousedown in fase capture su quel nodo disattiverebbe
  // tutti i pulsanti della pagina.
  function hasForeignInteractiveElements(card) {
    return [...card.querySelectorAll("a, button")].some((element) => {
      if (element.closest(".btn-plus-container")) return false;

      if (
        element.tagName === "A" &&
        (element.getAttribute("href") || "").includes("/all-inclusive")
      ) {
        return false;
      }

      return true;
    });
  }

  // Disabilita upsell
  function findUpsellCard(element) {
    if (!element) return null;

    let current = element;

    for (let depth = 0; depth < 10 && current; depth += 1) {
      const hasCardShape =
        current.classList.contains("rounded-lg") ||
        current.classList.contains("border") ||
        current.classList.contains("vueperslide");

      if (hasCardShape && isLikelyUpsellCard(current)) {
        // Un candidato che contiene altri pulsanti/link e' un contenitore
        // troppo grande: gli antenati successivi lo contengono a loro volta,
        // quindi inutili. Si passa ai selettori piu' precisi del fallback.
        if (!hasForeignInteractiveElements(current)) {
          return current;
        }
        break;
      }

      current = current.parentElement;
    }

    return (
      element.closest(".vueperslide") ||
      element.closest(".relative.w-full.rounded-lg") ||
      element.closest(".rounded-lg.bg-white") ||
      element.closest(".border.rounded-lg") ||
      null
    );
  }

  // Nasconde solo il contenuto interno della card upsell, lasciando la card visibile
  function hideUpsellContent(card) {
    const contentWrapper =
      card.querySelector(".btn-plus-container")?.closest(".flex.flex-col.justify-center.items-center") ||
      card.querySelector(".btn-plus-container")?.parentElement ||
      null;

    if (contentWrapper) {
      contentWrapper.classList.add(CLEAN_UPSELL_CONTENT_CLASS);
      hideElement(contentWrapper);
    }

    card.querySelectorAll("p").forEach((paragraph) => {
      const text = normalizeText(paragraph.textContent);

      if (
        text.includes("accresci le tue competenze") ||
        text.includes("accedendo a più corsi") ||
        text.includes("accedendo a piu corsi")
      ) {
        hideElement(paragraph);
      }
    });

    card.querySelectorAll(".btn-plus-container, img[src*='plus-square']").forEach((element) => {
      hideElement(element);
    });
  }

  // Pulisce la card upsell: blocca i click solo se e' davvero una card
  function cleanUpsellCard(card) {
    if (!card) return;

    // Contenitori troppo grandi (es. la griglia principale della homepage):
    // nasconde solo il contenuto upsell interno, senza mai bloccare i click.
    if (hasForeignInteractiveElements(card)) {
      hideUpsellContent(card);
      return;
    }

    card.classList.add(CLEAN_UPSELL_CARD_CLASS);
    blockClick(card);
    hideUpsellContent(card);
  }

  // Disabilita solo le card upsell
  function disableUpsellCourseBanners() {
    const textElements = document.querySelectorAll("p, h1, h2, h3, h4, h5, h6, span");

    for (const element of textElements) {
      if (!isUpsellText(element.textContent)) continue;

      const card = findUpsellCard(element);
      if (!card) continue;

      cleanUpsellCard(card);
    }

    for (const card of document.querySelectorAll(".vueperslide, .rounded-lg.bg-white, .border.rounded-lg")) {
      if (!isLikelyUpsellCard(card)) continue;
      cleanUpsellCard(card);
    }
  }

  // Esegue pulizia UI
  function cleanup() {
    addGlobalStyles();
    if (CONFIG.closeMarketingPopup) closeMarketingPopup();
    if (CONFIG.hideCookieBanner) hideCookieBanner();
    if (CONFIG.hidePerTeSection) hidePerTeSection();
    if (CONFIG.hideExamPlanningSection) hideExamPlanningSection();
    if (CONFIG.disableUpsellCourseBanners) disableUpsellCourseBanners();
    if (CONFIG.hideImportantCommunication) hideImportantCommunication();
    if (CONFIG.hideEnvironmentRegistrationPopup) hideEnvironmentRegistrationPopup();
    if (CONFIG.hideFooterSocialLinks) hideFooterSocialLinks();
    addAppelliSidebarLink();
    if (CONFIG.addHeaderTicketButton || CONFIG.addHeaderContattiButton) addHeaderSupportButtons();

    if (CONFIG.enhanceExamResultCards) {
      installExamResultObservers();
      ensureExamResultsLoaded();
      enhanceExamResultCards();
    }
  }

  cleanup();

  let scheduled = false;

  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;

    requestAnimationFrame(() => {
      scheduled = false;
      cleanup();
    });
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
