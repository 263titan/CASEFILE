import { animate, hover, inView, press, scroll, stagger } from "motion";

const ARCHIVAL_EASE = [0.22, 1, 0.36, 1] as const;
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

function isReducedMotion(): boolean {
  return reducedMotionQuery.matches;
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
  const hero = document.querySelector<HTMLElement>(".publication-hero, .intel-hero, .watch-hero");
  if (!hero || isReducedMotion()) return;

  const copyParts = [...hero.querySelectorAll<HTMLElement>(
    ".eyebrow, .hero-kicker, .intel-kicker, .watch-kicker, h1, .publication-intro, .intel-intro, .watch-intro, .hero-actions, .intel-hero-actions, .watch-actions, .hero-footnote, .intel-principles",
  )];
  if (copyParts.length > 0) {
    animate(
      copyParts,
      { opacity: [0.01, 1], transform: ["translate3d(0, 14px, 0)", "translate3d(0, 0, 0)"] },
      { duration: 0.58, delay: stagger(0.055), ease: ARCHIVAL_EASE },
    );
  }

  const art = hero.querySelector<HTMLElement>(".hero-art");
  if (!art) return;

  const layers = [...art.querySelectorAll<HTMLElement>(".art-core, .art-node, .art-stamp")];
  if (layers.length > 0) {
    animate(
      layers,
      { opacity: [0.01, 1], transform: ["scale(0.94)", "scale(1)"] },
      { duration: 0.62, delay: stagger(0.07, { startDelay: 0.14 }), ease: ARCHIVAL_EASE },
    );
  }

  // Interactive light-table pointer depth parallax
  const parallaxTargets: Array<{ el: HTMLElement; depth: number; baseTransform: string }> = [
    { selector: ".orbit-one", depth: 8, baseTransform: "translate(-50%, -50%) rotate(-28deg)" },
    { selector: ".orbit-two", depth: 12, baseTransform: "translate(-50%, -50%) rotate(36deg)" },
    { selector: ".art-core", depth: 10, baseTransform: "translate(-50%, -50%)" },
    { selector: ".node-a", depth: 18, baseTransform: "" },
    { selector: ".node-b", depth: 20, baseTransform: "" },
    { selector: ".node-c", depth: 15, baseTransform: "" },
    { selector: ".art-stamp", depth: 11, baseTransform: "rotate(-9deg)" },
  ].flatMap(({ selector, depth, baseTransform }) => {
    const el = art.querySelector<HTMLElement>(selector);
    return el ? [{ el, depth, baseTransform }] : [];
  });

  if (parallaxTargets.length === 0) return;

  const finePointer = window.matchMedia("(pointer: fine)").matches;
  if (!finePointer) return;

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
    if (rect.width === 0 || rect.height === 0) return;
    targetX = ((event.clientX - rect.left) / rect.width - 0.5) * 1.4;
    targetY = ((event.clientY - rect.top) / rect.height - 0.5) * 1.4;
    if (!rafId) rafId = window.requestAnimationFrame(applyParallax);
  });

  art.addEventListener("pointerleave", () => {
    targetX = 0;
    targetY = 0;
    for (const { el, baseTransform } of parallaxTargets) {
      animate(
        el,
        { transform: baseTransform || "translate3d(0px, 0px, 0)" },
        { type: "spring", stiffness: 220, damping: 24 },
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
    ".publication-card-grid .publication-card",
  ];

  for (const selector of groups) {
    const items = [...document.querySelectorAll<HTMLElement>(selector)];
    if (items.length === 0) continue;
    if (isReducedMotion()) {
      items.forEach((el) => {
        el.style.opacity = "1";
        el.style.transform = "none";
      });
      continue;
    }
    const parent = items[0].parentElement;
    if (!parent) continue;
    inView(
      parent,
      () => {
        animate(
          items.filter((el) => !el.hidden),
          { opacity: [0.01, 1], transform: ["translate3d(0, 14px, 0)", "translate3d(0, 0, 0)"] },
          { duration: 0.48, delay: stagger(0.055), ease: ARCHIVAL_EASE },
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
          { opacity: [0.01, 1], transform: ["translate3d(0, 16px, 0)", "translate3d(0, 0, 0)"] },
          { duration: 0.56, ease: ARCHIVAL_EASE },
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
          ease: ARCHIVAL_EASE,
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
    ".hero-primary, .intel-primary, .watch-primary, .button-like, .topic-chip, .claim-inspector-trigger, .case-actions button",
    (element) => {
      animate(element, { transform: "scale(0.972)" }, { duration: 0.1, ease: "easeOut" });
      return () => {
        animate(
          element,
          { transform: "scale(1)" },
          { type: "spring", stiffness: 460, damping: 26 },
        );
      };
    },
  );

  hover(
    ".publication-card, .watch-card, .intel-briefing-card, .featured-dossier",
    (element) => {
      animate(
        element,
        { transform: "translate3d(0, -3px, 0)" },
        { type: "spring", stiffness: 360, damping: 26 },
      );
      return () => {
        animate(
          element,
          { transform: "translate3d(0, 0, 0)" },
          { type: "spring", stiffness: 320, damping: 28 },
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
        { type: "spring", stiffness: 420, damping: 22 },
      );
    }
    const visibleCards = [...document.querySelectorAll<HTMLElement>(".publication-card:not([hidden]), .featured-dossier:not([hidden])")];
    if (visibleCards.length > 0) {
      animate(
        visibleCards,
        { opacity: [0.35, 1], transform: ["translate3d(0, 8px, 0)", "translate3d(0, 0, 0)"] },
        { duration: 0.28, delay: stagger(0.03), ease: ARCHIVAL_EASE },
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
            { duration: 0.42, ease: ARCHIVAL_EASE },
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
