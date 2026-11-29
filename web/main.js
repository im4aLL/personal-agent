const THEME_STORAGE_KEY = "personal-agent:theme";
const THEME_COLOURS = { dark: "#100e0b", light: "#f8f8f9" };

const root = document.documentElement;
const themeToggle = document.querySelector("[data-theme-toggle]");
const themeMeta = document.querySelector('meta[name="theme-color"]');
const menuToggle = document.querySelector("[data-menu-toggle]");
const nav = document.querySelector("[data-nav]");
const header = document.querySelector("[data-header]");
const typed = document.querySelector("[data-typed-text]");
const year = document.querySelector("[data-year]");
const themeShots = [...document.querySelectorAll("[data-shot]")];

const pageRegions = [document.querySelector("main"), document.querySelector("footer")];
const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const prefersReducedMotion = motionQuery.matches;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads the stored theme, ignoring private-mode storage errors.
 * @returns {string | null} The stored theme name, or null.
 */
function readStoredTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Persists the chosen theme when storage is available.
 * @param {string} theme The theme name to store.
 */
function storeTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage is optional; the theme still applies for this visit.
  }
}

/**
 * Points every theme-aware screenshot at the file for the active theme.
 * @param {string} theme Either "dark" or "light".
 */
function syncThemeShots(theme) {
  const key = theme === "light" ? "Light" : "Dark";

  for (const shot of themeShots) {
    const src = shot.dataset[`shot${key}`];
    const srcset = shot.dataset[`shot${key}Srcset`];

    if (src) {
      shot.setAttribute("src", src);
    }

    if (srcset) {
      shot.setAttribute("srcset", srcset);
    }
  }
}

/**
 * Applies a theme and keeps the toggle label and theme-colour meta in sync.
 * @param {string} theme Either "dark" or "light".
 */
function applyTheme(theme) {
  const isLight = theme === "light";

  root.dataset.theme = isLight ? "light" : "dark";
  syncThemeShots(isLight ? "light" : "dark");

  if (themeToggle) {
    themeToggle.setAttribute("aria-pressed", String(isLight));
    themeToggle.setAttribute(
      "aria-label",
      isLight ? "Switch to dark theme" : "Switch to light theme",
    );
  }

  if (themeMeta) {
    themeMeta.setAttribute("content", isLight ? THEME_COLOURS.light : THEME_COLOURS.dark);
  }
}

/**
 * Restores the saved theme and wires the header toggle.
 */
function initTheme() {
  const stored = readStoredTheme();

  applyTheme(root.dataset.theme === "light" || stored === "light" ? "light" : "dark");

  if (!themeToggle) {
    return;
  }

  themeToggle.addEventListener("click", () => {
    const next = root.dataset.theme === "light" ? "dark" : "light";

    applyTheme(next);
    storeTheme(next);
  });
}

/**
 * Opens or closes the mobile navigation sheet and pins the page behind it.
 * @param {boolean} open Whether the sheet should be open.
 */
function setMenu(open) {
  if (!nav || !menuToggle) {
    return;
  }

  nav.classList.toggle("is-open", open);
  menuToggle.classList.toggle("is-open", open);
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  document.body.classList.toggle("menu-open", open);
  pageRegions.forEach((region) => {
    if (region) {
      region.inert = open;
    }
  });
}

/**
 * Wires the mobile menu button, its links, Escape, and the desktop breakpoint.
 */
function initMenu() {
  if (!menuToggle || !nav) {
    return;
  }

  menuToggle.addEventListener("click", (event) => {
    const open = !nav.classList.contains("is-open");

    setMenu(open);

    // A pointer press should not throw a focus ring over the menu; a keyboard press should.
    if (open && event.detail === 0) {
      nav.querySelector("a")?.focus({ preventScroll: true });
    }
  });

  nav.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) {
      setMenu(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && nav.classList.contains("is-open")) {
      setMenu(false);
      menuToggle.focus();
    }
  });

  const desktop = window.matchMedia("(min-width: 901px)");

  desktop.addEventListener("change", (event) => {
    if (event.matches) {
      setMenu(false);
    }
  });
}

/**
 * Adds a subtle border once the page has moved away from the top.
 */
function initHeader() {
  if (!header) {
    return;
  }

  let scheduled = false;

  const update = () => {
    scheduled = false;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };

  const onScroll = () => {
    if (scheduled) {
      return;
    }

    scheduled = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  update();
}

/**
 * Types the example slash command once, then leaves it in place.
 */
async function initTyping() {
  if (!typed) {
    return;
  }

  const command = typed.dataset.typedText || "";

  if (!command) {
    return;
  }

  if (prefersReducedMotion) {
    typed.textContent = command;
    return;
  }

  typed.textContent = "";
  await sleep(450);

  for (let index = 1; index <= command.length; index += 1) {
    typed.textContent = command.slice(0, index);
    await sleep(48);
  }
}

/**
 * Splits an element's text into word spans while keeping nested markup.
 * @param {Node} node The node whose text nodes should be wrapped.
 */
function wrapWords(node) {
  const children = [...node.childNodes];

  for (const child of children) {
    if (child.nodeType === Node.TEXT_NODE) {
      const fragment = document.createDocumentFragment();

      for (const part of child.textContent.split(/(\s+)/)) {
        if (!part) {
          continue;
        }

        if (/^\s+$/.test(part)) {
          fragment.append(part);
          continue;
        }

        const word = document.createElement("span");

        word.className = "w";
        word.textContent = part;
        fragment.append(word);
      }

      child.replaceWith(fragment);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      wrapWords(child);
    }
  }
}

/**
 * Lights the local-first statement word by word as it crosses the viewport.
 */
function initStatement() {
  const section = document.querySelector("[data-statement]");
  const text = document.querySelector("[data-statement-text]");

  if (!section || !text) {
    return;
  }

  wrapWords(text);

  const words = [...text.querySelectorAll(".w")];

  if (words.length === 0) {
    return;
  }

  if (prefersReducedMotion) {
    words.forEach((word) => word.classList.add("is-on"));
    return;
  }

  let scheduled = false;

  const update = () => {
    scheduled = false;

    if (motionQuery.matches) {
      words.forEach((word) => word.classList.add("is-on"));
      return;
    }

    const rect = text.getBoundingClientRect();
    const viewport = window.innerHeight;
    const start = viewport * 0.85;
    const end = viewport * 0.45;
    const span = Math.max(1, start - end + rect.height);
    const progress = Math.min(1, Math.max(0, (start - rect.top) / span));
    const lit = Math.round(progress * words.length);

    words.forEach((word, index) => {
      word.classList.toggle("is-on", index < lit);
    });
  };

  const requestUpdate = () => {
    if (scheduled) {
      return;
    }

    scheduled = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener("scroll", requestUpdate, { passive: true });
  window.addEventListener("resize", requestUpdate);
  update();
}

/**
 * Turns the screenshot switcher into an accessible tab list.
 */
function initPreview() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const panels = [...document.querySelectorAll('[role="tabpanel"]')];

  if (tabs.length === 0 || panels.length === 0) {
    return;
  }

  /**
   * Selects one tab and shows its panel.
   * @param {HTMLElement} tab The tab to activate.
   * @param {boolean} [moveFocus] Whether keyboard focus should follow.
   */
  const select = (tab, moveFocus = false) => {
    const target = tab.getAttribute("aria-controls");

    tabs.forEach((other) => {
      const active = other === tab;

      other.setAttribute("aria-selected", String(active));
      other.tabIndex = active ? 0 : -1;
    });

    panels.forEach((panel) => {
      panel.hidden = panel.id !== target;
    });

    if (moveFocus) {
      tab.focus();
    }
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab));

    tab.addEventListener("keydown", (event) => {
      let nextIndex = index;

      if (event.key === "ArrowRight") {
        nextIndex = (index + 1) % tabs.length;
      } else if (event.key === "ArrowLeft") {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = tabs.length - 1;
      } else {
        return;
      }

      event.preventDefault();
      select(tabs[nextIndex], true);
    });
  });
}

/**
 * Marks the nav link for the section currently under the header.
 */
function initScrollSpy() {
  const links = [...document.querySelectorAll('.nav__link[href^="#"]')];

  if (links.length === 0) {
    return;
  }

  const entries = links
    .map((link) => {
      const id = link.getAttribute("href");

      return id && id.length > 1 ? { link, section: document.querySelector(id) } : null;
    })
    .filter((entry) => entry && entry.section);

  if (entries.length === 0) {
    return;
  }

  let scheduled = false;

  const update = () => {
    scheduled = false;

    const line = window.scrollY + 64 + 120;
    let current = null;

    for (const entry of entries) {
      if (entry.section.offsetTop <= line) {
        current = entry;
      }
    }

    for (const entry of entries) {
      const active = entry === current;

      entry.link.classList.toggle("is-active", active);

      if (active) {
        entry.link.setAttribute("aria-current", "location");
      } else {
        entry.link.removeAttribute("aria-current");
      }
    }
  };

  const requestUpdate = () => {
    if (scheduled) {
      return;
    }

    scheduled = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener("scroll", requestUpdate, { passive: true });
  window.addEventListener("resize", requestUpdate);
  update();
}

/**
 * Keeps the footer copyright year current.
 */
function initYear() {
  if (year) {
    year.textContent = String(new Date().getFullYear());
  }
}

initTheme();
initMenu();
initHeader();
initPreview();
initScrollSpy();
initStatement();

motionQuery.addEventListener("change", (event) => {
  if (!event.matches) {
    return;
  }

  document.querySelectorAll("[data-statement-text] .w").forEach((word) => {
    word.classList.add("is-on");
  });
});
initYear();
initTyping();
