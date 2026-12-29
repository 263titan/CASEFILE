import { animate, hover, inView, press, scroll, stagger } from "motion";

const MATRIX_EASE = [0.16, 1, 0.3, 1] as const;
const MATRIX_GLYPHS = "01アイウエオカキクケコサシスセソタチツテトナニヌネノCF◈◇⟐";
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

function isReducedMotion(): boolean {
  return reducedMotionQuery.matches;
}

function initMatrixRain(): void {
  const canvas = document.querySelector<HTMLCanvasElement>(".cf-matrix-rain");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let fontSize = 15;
  let columns: Array<{ y: number; speed: number; trail: number }> = [];
  let rafId = 0;
  let lastTime = 0;
  let pointerX = -9999;
  let pointerY = -9999;
  let running = false;

  const buildColumns = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    fontSize = width < 640 ? 14 : 16;
    const step = width < 640 ? 28 : 24;
    const count = Math.max(12, Math.floor(width / step));
    columns = Array.from({ length: count }, (_, index) => ({
      y: Math.random() * (height / fontSize) * -1.4,
      speed: 4.5 + (index % 5) * 1.15 + Math.random() * 2.2,
      trail: 10 + Math.floor(Math.random() * 14),
    }));
  };

  const renderFrame = (now: number) => {
    rafId = 0;
    if (!running || isReducedMotion() || document.hidden) return;
    const dt = Math.min(0.08, Math.max(0.008, (now - lastTime) / 1000));
    lastTime = now;

    ctx.fillStyle = "rgba(4, 7, 5, 0.16)";
    ctx.fillRect(0, 0, width, height);
    ctx.font = `${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;

    const step = width / columns.length;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      col.y += col.speed * dt;
      const x = Math.round(i * step + step * 0.2);
      const y = Math.round(col.y * fontSize);
      const glyph = MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)];
      const dist = Math.hypot(x - pointerX, y - pointerY);
      const nearPointer = dist < 130;

      ctx.fillStyle = nearPointer ? "#b8ffdb" : "#2dff95";
      ctx.fillText(glyph, x, y);

      if (col.y > height / fontSize + col.trail && Math.random() > 0.96) {
        col.y = Math.random() * -14;
      }
    }

    rafId = window.requestAnimationFrame(renderFrame);
  };

  const start = () => {
    if (isReducedMotion() || document.hidden || running) return;
    running = true;
    buildColumns();
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(renderFrame);
  };

  const stop = () => {
    running = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    ctx.clearRect(0, 0, width, height);
  };

  window.addEventListener("resize", () => {
    if (running) buildColumns();
  });

  if (window.matchMedia("(pointer: fine)").matches) {
    window.addEventListener("pointermove", (event) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
    }, { passive: true });
    window.addEventListener("pointerleave", () => {
      pointerX = -9999;
      pointerY = -9999;
    }, { passive: true });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else start();
  });

  reducedMotionQuery.addEventListener("change", (event) => {
    if (event.matches) stop();
    else start();
  });

  start();
}

function initPhosphorSpotlight(): void {
  if (isReducedMotion() || !window.matchMedia("(pointer: fine)").matches) return;
  const targets = document.querySelectorAll<HTMLElement>(
    ".hero-art, .publication-card, .featured-dossier, .watch-card, .intel-briefing-card, .intel-source-card, .intel-run-card, .workspace-tools",
  );
  targets.forEach((el) => {
    el.addEventListener("pointermove", (event) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      el.style.setProperty("--mx", `${x.toFixed(1)}%`);
      el.style.setProperty("--my", `${y.toFixed(1)}%`);
    }, { passive: true });
  });
}

function initScrollProgress(): void {
  const bar = document.querySelector<HTMLElement>(".cf-scroll-progress-bar");
  if (!bar) return;
  if (isReducedMotion()) {
    bar.style.transform = "scaleX(0)";
    return;
  }
  bar.style.transformOrigin = "0% 50%";
  scroll(
    animate(bar, { transform: ["scaleX(0)", "scaleX(1)"] }, { ease: "linear" }),
  );
}

function initHeroChoreography(): void {
  const hero = document.querySelector<HTMLElement>(".publication-hero, .intel-hero, .watch-hero, .breach-hero, .workspace-entry");
  if (!hero || isReducedMotion()) return;

  // Keep full contrast (opacity stays 1) so WCAG 2.2 AA scans never catch mid-fade text.
  const copyParts = [...hero.querySelectorAll<HTMLElement>(
    ".publication-hero-copy > .eyebrow, .intel-hero-copy > .eyebrow, .watch-hero > div > .eyebrow, .breach-hero .eyebrow, .workspace-entry .eyebrow, .hero-kicker, .intel-kicker, .watch-kicker, .breach-index, .workspace-kicker, h1, .publication-intro, .intel-intro, .watch-intro, .breach-lede, .workspace-intro, .hero-actions, .intel-hero-actions, .watch-actions, .breach-actions, .workspace-entry-actions, .hero-footnote, .intel-principles",
  )];
  if (copyParts.length > 0) {
    animate(
      copyParts,
      { transform: ["translate3d(0, 14px, 0)", "translate3d(0, 0, 0)"] },
      { duration: 0.56, delay: stagger(0.05), ease: MATRIX_EASE },
    );
  }

  const art = hero.querySelector<HTMLElement>(".hero-art");
  if (!art) return;

  const layers = [...art.querySelectorAll<HTMLElement>(".art-core, .art-node, .art-stamp")];
  if (layers.length > 0) {
    animate(
      layers,
      { transform: ["scale(0.94)", "scale(1)"] },
      { duration: 0.62, delay: stagger(0.07, { startDelay: 0.1 }), ease: MATRIX_EASE },
    );
  }

  // Interactive Matrix chamber pointer depth parallax
  const parallaxTargets: Array<{ el: HTMLElement; depth: number; baseTransform: string }> = [
    { selector: ".orbit-one", depth: 10, baseTransform: "translate(-50%, -50%) rotate(-28deg)" },
    { selector: ".orbit-two", depth: 15, baseTransform: "translate(-50%, -50%) rotate(36deg)" },
    { selector: ".art-core", depth: 12, baseTransform: "translate(-50%, -50%)" },
    { selector: ".node-a", depth: 22, baseTransform: "" },
    { selector: ".node-b", depth: 24, baseTransform: "" },
    { selector: ".node-c", depth: 18, baseTransform: "" },
    { selector: ".art-stamp", depth: 14, baseTransform: "rotate(-9deg)" },
  ].flatMap(({ selector, depth, baseTransform }) => {
    const el = art.querySelector<HTMLElement>(selector);
    return el ? [{ el, depth, baseTransform }] : [];
  });

  if (parallaxTargets.length === 0 || !window.matchMedia("(pointer: fine)").matches) return;

  let rafId = 0;
  let targetX = 0;
  let targetY = 0;

  const applyParallax = () => {
    rafId = 0;
    if (isReducedMotion()) return;
    for (const { el, depth, baseTransform } of parallaxTargets) {
      const dx = (targetX * depth).toFixed(2);
      const dy = (targetY * depth).toFixed(2);
      const shift = `translate3d(${dx}px, ${dy}px, 0)`;
      el.style.transform = baseTransform ? `${baseTransform} ${shift}` : shift;
    }
  };

  art.addEventListener("pointermove", (event) => {
    if (isReducedMotion()) return;
    const rect = art.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    targetX = ((event.clientX - rect.left) / rect.width - 0.5) * 1.5;
    targetY = ((event.clientY - rect.top) / rect.height - 0.5) * 1.5;
    if (!rafId) rafId = window.requestAnimationFrame(applyParallax);
  });

  art.addEventListener("pointerleave", () => {
    targetX = 0;
    targetY = 0;
    for (const { el, baseTransform } of parallaxTargets) {
      animate(
        el,
        { transform: baseTransform || "translate3d(0px, 0px, 0)" },
        { type: "spring", stiffness: 240, damping: 24 },
      );
    }
  });
}

function initScrollReveals(): void {
  const groups = [
    ".publication-principles > div",
    ".story-steps .story-step",
    ".watch-grid .watch-card",
    ".watch-record-grid > article",
    ".intel-briefing-grid .intel-briefing-card",
    ".intel-source-group",
    ".intel-pipeline-grid > article",
    ".breach-action-grid > div",
    ".workspace-tools > article",
    ".publication-card-grid .publication-card",
  ];

  for (const selector of groups) {
    const items = [...document.querySelectorAll<HTMLElement>(selector)];
    if (items.length === 0 || isReducedMotion()) continue;
    const parent = items[0].parentElement;
    if (!parent) continue;
    inView(
      parent,
      () => {
        animate(
          items.filter((el) => !el.hidden),
          { transform: ["translate3d(0, 14px, 0)", "translate3d(0, 0, 0)"] },
          { duration: 0.48, delay: stagger(0.05), ease: MATRIX_EASE },
        );
      },
      { amount: 0.08 },
    );
  }

  const singleSections = document.querySelectorAll<HTMLElement>(
    ".intelligence-entry, .breach-home-entry, .featured-dossier-wrap, .publication-standard, .intel-boundary",
  );
  singleSections.forEach((section) => {
    if (isReducedMotion()) return;
    inView(
      section,
      () => {
        animate(
          section,
          { transform: ["translate3d(0, 14px, 0)", "translate3d(0, 0, 0)"] },
          { duration: 0.52, ease: MATRIX_EASE },
        );
      },
      { amount: 0.1 },
    );
  });
}

function initTelemetryCountUps(): void {
  if (isReducedMotion()) return;
  const counters = document.querySelectorAll<HTMLElement>(
    ".intelligence-entry-stats strong, .intel-run-stats strong",
  );
  counters.forEach((el) => {
    const raw = el.textContent?.trim() ?? "";
    if (!/^\d+$/.test(raw)) return;
    const target = Number.parseInt(raw, 10);
    if (!Number.isFinite(target) || target <= 0 || target > 100000) return;
    el.dataset.targetCount = String(target);
    inView(
      el,
      () => {
        animate(0, target, {
          duration: 0.72,
          ease: MATRIX_EASE,
          onUpdate: (latest) => {
            el.textContent = String(Math.round(latest));
          },
          onComplete: () => {
            el.textContent = String(target);
          },
        });
      },
      { amount: 0.5 },
    );
  });
}

function initTactileControls(): void {
  if (isReducedMotion()) return;

  press(
    ".hero-primary, .intel-primary, .watch-primary, .breach-primary, .workspace-primary, .button-like, .topic-chip, .claim-inspector-trigger, .case-actions button",
    (element) => {
      animate(element, { transform: "scale(0.968)" }, { duration: 0.09, ease: "easeOut" });
      return () => {
        animate(
          element,
          { transform: "scale(1)" },
          { type: "spring", stiffness: 520, damping: 24 },
        );
      };
    },
  );

  hover(
    ".publication-card, .watch-card, .intel-briefing-card, .featured-dossier, .intel-source-card",
    (element) => {
      animate(
        element,
        { transform: "translate3d(0, -3px, 0)" },
        { type: "spring", stiffness: 380, damping: 25 },
      );
      return () => {
        animate(
          element,
          { transform: "translate3d(0, 0, 0)" },
          { type: "spring", stiffness: 340, damping: 28 },
        );
      };
    },
  );
}

function initTopicRailFeedback(): void {
  const rail = document.querySelector<HTMLElement>(".topic-rail");
  if (!rail) return;

  window.addEventListener("cf:archive-filtered", () => {
    if (isReducedMotion()) return;
    const countBadge = document.querySelector<HTMLElement>("#result-count");
    if (countBadge) {
      animate(
        countBadge,
        { transform: ["scale(1.08)", "scale(1)"] },
        { type: "spring", stiffness: 460, damping: 22 },
      );
    }
    const visibleCards = [...document.querySelectorAll<HTMLElement>(".publication-card:not([hidden]), .featured-dossier:not([hidden])")];
    if (visibleCards.length > 0) {
      animate(
        visibleCards,
        { transform: ["translate3d(0, 8px, 0)", "translate3d(0, 0, 0)"] },
        { duration: 0.28, delay: stagger(0.03), ease: MATRIX_EASE },
      );
    }
  });
}

function initRelationshipGraph(): void {
  const svg = document.querySelector<SVGSVGElement>("svg.relationships");
  if (!svg) return;

  const nodes = [...svg.querySelectorAll<SVGAElement>("a[data-node-id]")];
  const edges = [...svg.querySelectorAll<SVGLineElement>("line[data-edge-from][data-edge-to]")];
  const statusEl = document.querySelector<HTMLElement>("#relationship-live-status");
  if (nodes.length === 0) return;

  const defaultStatus = statusEl?.textContent ?? "Hover or focus a node to trace connected sources, evidence and claims.";

  const neighbors = new Map<string, Set<string>>();
  for (const node of nodes) {
    const id = node.dataset.nodeId;
    if (id) neighbors.set(id, new Set([id]));
  }
  for (const edge of edges) {
    const from = edge.dataset.edgeFrom;
    const to = edge.dataset.edgeTo;
    if (from && to) {
      neighbors.get(from)?.add(to);
      neighbors.get(to)?.add(from);
    }
  }

  function clearHighlight() {
    svg?.classList.remove("has-active-node");
    nodes.forEach((node) => node.classList.remove("is-active-node", "is-connected", "is-dimmed"));
    edges.forEach((edge) => {
      edge.classList.remove("is-active-edge", "is-dimmed");
      edge.style.strokeDashoffset = "";
      edge.style.strokeDasharray = "";
    });
    if (statusEl) statusEl.textContent = defaultStatus;
  }

  function highlightNode(nodeId: string, label: string) {
    const connected = neighbors.get(nodeId) ?? new Set([nodeId]);
    svg?.classList.add("has-active-node");
    let linkCount = 0;

    nodes.forEach((node) => {
      const id = node.dataset.nodeId ?? "";
      const isActive = id === nodeId;
      const isConnected = connected.has(id);
      node.classList.toggle("is-active-node", isActive);
      node.classList.toggle("is-connected", !isActive && isConnected);
      node.classList.toggle("is-dimmed", !isConnected);
    });

    edges.forEach((edge) => {
      const from = edge.dataset.edgeFrom ?? "";
      const to = edge.dataset.edgeTo ?? "";
      const isMatch = from === nodeId || to === nodeId;
      edge.classList.toggle("is-active-edge", isMatch);
      edge.classList.toggle("is-dimmed", !isMatch);
      if (isMatch) {
        linkCount++;
        if (!isReducedMotion()) {
          const length = typeof edge.getTotalLength === "function" ? edge.getTotalLength() : 200;
          edge.style.strokeDasharray = `${length}`;
          animate(
            edge,
            { strokeDashoffset: [length, 0] },
            { duration: 0.42, ease: MATRIX_EASE },
          );
        }
      } else {
        edge.style.strokeDasharray = "";
        edge.style.strokeDashoffset = "";
      }
    });

    if (statusEl) {
      statusEl.textContent = `Tracing ${nodeId} (${label}) — ${linkCount} direct ${linkCount === 1 ? "link" : "links"} highlighted.`;
    }
  }

  nodes.forEach((node) => {
    const id = node.dataset.nodeId;
    const label = node.dataset.nodeLabel ?? id ?? "record";
    if (!id) return;
    node.addEventListener("pointerenter", () => highlightNode(id, label));
    node.addEventListener("focus", () => highlightNode(id, label));
    node.addEventListener("pointerleave", clearHighlight);
    node.addEventListener("blur", clearHighlight);
  });

  svg.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clearHighlight();
  });
}

function initCaseIndexSpy(): void {
  const sidebar = document.querySelector<HTMLElement>(".case-sidebar");
  if (!sidebar || !("IntersectionObserver" in window)) return;
  const links = [...sidebar.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const sections = links
    .map((link) => {
      const id = link.getAttribute("href")?.slice(1);
      return id ? { link, section: document.getElementById(id) } : null;
    })
    .filter((entry): entry is { link: HTMLAnchorElement; section: HTMLElement } => Boolean(entry?.section));

  if (sections.length === 0) return;

  const setActive = (activeLink: HTMLAnchorElement) => {
    links.forEach((link) => {
      const active = link === activeLink;
      link.classList.toggle("is-active-section", active);
      if (active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length === 0) return;
      const match = sections.find((entry) => entry.section === visible[0].target);
      if (match) setActive(match.link);
    },
    { rootMargin: "-15% 0px -65% 0px", threshold: 0.05 },
  );

  sections.forEach(({ section }) => observer.observe(section));
}

function initCasefileMotion(): void {
  initMatrixRain();
  initPhosphorSpotlight();
  initScrollProgress();
  initHeroChoreography();
  initScrollReveals();
  initTelemetryCountUps();
  initTactileControls();
  initTopicRailFeedback();
  initRelationshipGraph();
  initCaseIndexSpy();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCasefileMotion, { once: true });
} else {
  initCasefileMotion();
}
