const canvas = document.querySelector("#caseboard-canvas");
if (canvas) {
  const context = canvas.getContext("2d");
  const noteInput = document.querySelector("#caseboard-note");
  const kindInput = document.querySelector("#caseboard-kind");
  const addButton = document.querySelector("#caseboard-add");
  const connectButton = document.querySelector("#caseboard-connect");
  const resetButton = document.querySelector("#caseboard-reset");
  const cardList = document.querySelector("#caseboard-card-list");
  const countLabel = document.querySelector("#caseboard-count");
  const emptyState = document.querySelector("#caseboard-empty");
  const cards = [];
  const links = [];
  const palette = {
    question: { fill: "#132018", line: "#f6c453", glow: "rgba(246, 196, 83, 0.3)", label: "QUESTION" },
    evidence: { fill: "#0c221d", line: "#4de8d6", glow: "rgba(77, 232, 214, 0.3)", label: "EVIDENCE" },
    entity: { fill: "#0b2416", line: "#2dff95", glow: "rgba(45, 255, 149, 0.32)", label: "ENTITY" },
    uncertainty: { fill: "#231416", line: "#ff7b6b", glow: "rgba(255, 123, 107, 0.3)", label: "UNCERTAINTY" },
    task: { fill: "#151728", line: "#b7a6ff", glow: "rgba(183, 166, 255, 0.28)", label: "NEXT ACTION" },
  };
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const cardWidth = 170;
  const cardHeight = 90;
  const gridStep = 24;
  let connectMode = false;
  let connectFrom = null;
  let dragId = null;
  let dragOffset = { x: 0, y: 0 };
  let hoveredId = null;
  let pointerPoint = null;
  let selectedId = null;
  let nextId = 1;
  let frameId = null;
  let lastFrameTime = 0;
  let pulsePhase = 0;

  function prefersReducedMotion() {
    return reducedMotionQuery.matches;
  }

  function dimensions() {
    const rect = canvas.getBoundingClientRect();
    return { width: Math.max(320, rect.width), height: Math.max(420, rect.height) };
  }

  function clampCards(width, height) {
    for (const card of cards) {
      card.x = Math.max(8, Math.min(Math.max(8, width - 178), card.x));
      card.y = Math.max(8, Math.min(Math.max(8, height - 98), card.y));
      if (typeof card.targetX === "number") {
        card.targetX = Math.max(8, Math.min(Math.max(8, width - 178), card.targetX));
      }
      if (typeof card.targetY === "number") {
        card.targetY = Math.max(8, Math.min(Math.max(8, height - 98), card.targetY));
      }
    }
  }

  function bezierPoint(p0, p1, p2, p3, t) {
    const inv = 1 - t;
    return {
      x: inv ** 3 * p0.x + 3 * inv ** 2 * t * p1.x + 3 * inv * t ** 2 * p2.x + t ** 3 * p3.x,
      y: inv ** 3 * p0.y + 3 * inv ** 2 * t * p1.y + 3 * inv * t ** 2 * p2.y + t ** 3 * p3.y,
    };
  }

  function edgeControlPoints(fromPoint, toPoint) {
    const dx = toPoint.x - fromPoint.x;
    const dy = toPoint.y - fromPoint.y;
    const bend = Math.max(36, Math.min(110, Math.hypot(dx, dy) * 0.35));
    if (Math.abs(dx) >= Math.abs(dy)) {
      const sign = dx >= 0 ? 1 : -1;
      return [
        { x: fromPoint.x + bend * sign, y: fromPoint.y },
        { x: toPoint.x - bend * sign, y: toPoint.y },
      ];
    }
    const sign = dy >= 0 ? 1 : -1;
    return [
      { x: fromPoint.x, y: fromPoint.y + bend * sign },
      { x: toPoint.x, y: toPoint.y - bend * sign },
    ];
  }

  function resize() {
    const { width, height } = dimensions();
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    clampCards(width, height);
    draw();
  }

  function scheduleFrame() {
    if (frameId !== null) return;
    lastFrameTime = performance.now();
    frameId = window.requestAnimationFrame(tick);
  }

  function tick(now) {
    frameId = null;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    const reduce = prefersReducedMotion();
    let keepRunning = false;

    for (const card of cards) {
      if (reduce) {
        card.enter = 1;
        card.lift = hoveredId === card.id || selectedId === card.id ? 1 : 0;
        if (typeof card.targetX === "number") card.x = card.targetX;
        if (typeof card.targetY === "number") card.y = card.targetY;
      } else {
        const enter = typeof card.enter === "number" ? card.enter : 1;
        if (enter < 0.999) {
          card.enter = Math.min(1, enter + (1 - enter) * Math.min(1, dt * 11));
          keepRunning = true;
        } else card.enter = 1;

        const targetLift = dragId === card.id ? 1.4 : hoveredId === card.id || selectedId === card.id ? 1 : 0;
        const lift = typeof card.lift === "number" ? card.lift : 0;
        if (Math.abs(targetLift - lift) > 0.005) {
          card.lift = lift + (targetLift - lift) * Math.min(1, dt * 14);
          keepRunning = true;
        } else card.lift = targetLift;

        if (dragId !== card.id && typeof card.targetX === "number" && typeof card.targetY === "number") {
          const dx = card.targetX - card.x;
          const dy = card.targetY - card.y;
          if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
            card.x += dx * Math.min(1, dt * 16);
            card.y += dy * Math.min(1, dt * 16);
            keepRunning = true;
          } else {
            card.x = card.targetX;
            card.y = card.targetY;
          }
        }
      }
    }

    const activeFocusId = selectedId ?? hoveredId;
    const hasActiveLinks = activeFocusId !== null && links.some((link) => link.from === activeFocusId || link.to === activeFocusId);
    if (!reduce && hasActiveLinks) {
      pulsePhase = (pulsePhase + dt * 0.45) % 1;
      keepRunning = true;
    }

    draw();
    if (keepRunning) scheduleFrame();
  }

  function draw() {
    if (!context) return;
    const { width, height } = dimensions();
    const activeFocusId = selectedId ?? hoveredId;
    const reduce = prefersReducedMotion();
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#040806";
    context.fillRect(0, 0, width, height);

    context.fillStyle = "rgba(45, 255, 149, 0.22)";
    for (let x = 20; x < width; x += gridStep) {
      for (let y = 20; y < height; y += gridStep) {
        context.beginPath();
        context.arc(x, y, 0.95, 0, Math.PI * 2);
        context.fill();
      }
    }

    for (const link of links) {
      const from = cards.find((card) => card.id === link.from);
      const to = cards.find((card) => card.id === link.to);
      if (!from || !to) continue;
      const p0 = { x: from.x + cardWidth / 2, y: from.y + cardHeight / 2 };
      const p3 = { x: to.x + cardWidth / 2, y: to.y + cardHeight / 2 };
      const [p1, p2] = edgeControlPoints(p0, p3);
      const isHighlighted = activeFocusId !== null && (link.from === activeFocusId || link.to === activeFocusId);

      context.save();
      context.beginPath();
      context.moveTo(p0.x, p0.y);
      context.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      context.strokeStyle = isHighlighted ? "#2dff95" : activeFocusId !== null ? "#1d3829" : "#2f7a53";
      context.lineWidth = isHighlighted ? 2.4 : 1.5;
      context.globalAlpha = isHighlighted ? 1 : activeFocusId !== null ? 0.55 : 0.85;
      context.stroke();

      if (isHighlighted && !reduce) {
        const dot = bezierPoint(p0, p1, p2, p3, pulsePhase);
        context.beginPath();
        context.arc(dot.x, dot.y, 3.6, 0, Math.PI * 2);
        context.fillStyle = "#a8ffd0";
        context.fill();
      }
      context.restore();
    }

    if (connectMode && connectFrom !== null && pointerPoint) {
      const sourceCard = cards.find((card) => card.id === connectFrom);
      if (sourceCard) {
        const p0 = { x: sourceCard.x + cardWidth / 2, y: sourceCard.y + cardHeight / 2 };
        const [p1, p2] = edgeControlPoints(p0, pointerPoint);
        context.save();
        context.setLineDash([6, 5]);
        context.beginPath();
        context.moveTo(p0.x, p0.y);
        context.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, pointerPoint.x, pointerPoint.y);
        context.strokeStyle = "#2dff95";
        context.lineWidth = 1.8;
        context.stroke();
        context.restore();
      }
    }

    for (const card of cards) {
      const tone = palette[card.kind] || palette.question;
      const enter = typeof card.enter === "number" ? card.enter : 1;
      const lift = typeof card.lift === "number" ? card.lift : 0;
      const isSelected = selectedId === card.id;
      const isHovered = hoveredId === card.id;
      const isConnected = activeFocusId !== null && links.some((link) =>
        (link.from === activeFocusId && link.to === card.id) || (link.to === activeFocusId && link.from === card.id));
      const scale = 0.92 + enter * 0.08 + (dragId === card.id ? 0.015 : 0);
      const yOffset = -lift * 2;
      const centerX = card.x + cardWidth / 2;
      const centerY = card.y + cardHeight / 2 + yOffset;

      context.save();
      context.globalAlpha = enter * (activeFocusId !== null && !isSelected && !isHovered && !isConnected ? 0.62 : 1);
      context.translate(centerX, centerY);
      context.scale(scale, scale);
      context.translate(-cardWidth / 2, -cardHeight / 2);

      if (lift > 0.05) {
        context.shadowColor = isSelected ? "rgba(45, 255, 149, 0.36)" : tone.glow;
        context.shadowBlur = 16 * lift;
        context.shadowOffsetY = 6 * lift;
      }

      context.fillStyle = tone.fill;
      context.strokeStyle = isSelected ? "#2dff95" : isHovered || isConnected ? "#4de8d6" : tone.line;
      context.lineWidth = isSelected ? 2.5 : isHovered ? 1.8 : 1;
      context.beginPath();
      context.roundRect(0, 0, cardWidth, cardHeight, 5);
      context.fill();
      context.shadowColor = "transparent";
      context.shadowBlur = 0;
      context.shadowOffsetY = 0;
      context.stroke();

      context.fillStyle = tone.line;
      context.font = "9px ui-monospace, monospace";
      context.fillText(tone.label, 12, 18);

      context.fillStyle = "#e8e9e5";
      context.font = "12px system-ui, sans-serif";
      const words = card.text.split(/\s+/);
      let line = "";
      let lineY = 42;
      for (const word of words) {
        const next = line ? line + " " + word : word;
        if (context.measureText(next).width > 145 && line) {
          context.fillText(line, 12, lineY);
          line = word;
          lineY += 16;
          if (lineY > 76) break;
        } else line = next;
      }
      if (line && lineY <= 76) context.fillText(line, 12, lineY);

      context.fillStyle = "#8d9796";
      context.font = "8px ui-monospace, monospace";
      context.fillText("CF-" + String(card.id).padStart(3, "0"), 12, 83);
      context.restore();
    }

    canvas.style.cursor = connectMode ? "crosshair" : dragId !== null ? "grabbing" : hoveredId !== null ? "grab" : "default";
    emptyState.hidden = cards.length > 0;
  }

  function renderList() {
    cardList.replaceChildren();
    countLabel.textContent = cards.length + (cards.length === 1 ? " CARD" : " CARDS");
    if (!cards.length) {
      const item = document.createElement("li");
      item.className = "footnote";
      item.textContent = "No cards on this board yet.";
      cardList.append(item);
      return;
    }
    for (const card of cards) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "caseboard-list-card";
      button.setAttribute("aria-pressed", String(selectedId === card.id));
      const label = document.createElement("span");
      const linkCount = links.filter((link) => link.from === card.id || link.to === card.id).length;
      label.textContent = (palette[card.kind]?.label || "CARD")
        + " · CF-" + String(card.id).padStart(3, "0")
        + (linkCount ? " · " + linkCount + (linkCount === 1 ? " LINK" : " LINKS") : "");
      const description = document.createElement("strong");
      description.textContent = card.text;
      button.append(label, description);
      button.addEventListener("mouseenter", () => {
        hoveredId = card.id;
        scheduleFrame();
      });
      button.addEventListener("mouseleave", () => {
        if (hoveredId === card.id) hoveredId = null;
        scheduleFrame();
      });
      button.addEventListener("click", () => {
        if (connectMode && connectFrom !== null && connectFrom !== card.id) {
          addLink(connectFrom, card.id);
          setConnectMode(false);
        } else {
          selectedId = card.id;
          if (connectMode) {
            connectFrom = card.id;
            connectButton.textContent = "Choose second card…";
          }
        }
        renderList();
        scheduleFrame();
      });
      item.append(button);
      cardList.append(item);
    }
  }

  function setConnectMode(enabled) {
    connectMode = Boolean(enabled);
    connectFrom = null;
    connectButton.setAttribute("aria-pressed", String(connectMode));
    connectButton.textContent = connectMode ? "Choose first card…" : "Connect cards";
    draw();
  }

  function addLink(from, to) {
    if (!links.some((link) => (link.from === from && link.to === to) || (link.from === to && link.to === from))) {
      links.push({ from, to });
    }
  }

  function addCard() {
    const text = noteInput.value.trim();
    if (!text) {
      noteInput.focus();
      return;
    }
    const { width } = dimensions();
    const offset = (cards.length % 5) * 24;
    const card = {
      id: nextId++,
      text,
      kind: kindInput.value,
      x: Math.max(16, Math.min(width - 186, 20 + offset)),
      y: 20 + Math.floor(cards.length / 5) * 116 + offset,
      enter: prefersReducedMotion() ? 1 : 0.01,
      lift: 0,
    };
    card.targetX = card.x;
    card.targetY = card.y;
    cards.push(card);
    selectedId = card.id;
    noteInput.value = "";
    renderList();
    scheduleFrame();
    noteInput.focus();
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function cardAt(point) {
    return [...cards].reverse().find((card) => point.x >= card.x && point.x <= card.x + cardWidth && point.y >= card.y && point.y <= card.y + cardHeight);
  }

  canvas.addEventListener("pointerdown", (event) => {
    const point = pointerPosition(event);
    pointerPoint = point;
    const card = cardAt(point);
    if (!card) {
      if (!connectMode) {
        selectedId = null;
        renderList();
        scheduleFrame();
      }
      return;
    }
    selectedId = card.id;
    if (connectMode) {
      if (connectFrom !== null && connectFrom !== card.id) {
        addLink(connectFrom, card.id);
        setConnectMode(false);
      } else {
        connectFrom = card.id;
        connectButton.textContent = "Choose second card…";
      }
    } else {
      dragId = card.id;
      dragOffset = { x: point.x - card.x, y: point.y - card.y };
      canvas.setPointerCapture(event.pointerId);
    }
    renderList();
    scheduleFrame();
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = pointerPosition(event);
    pointerPoint = point;
    if (dragId === null) {
      const card = cardAt(point);
      const nextHover = card ? card.id : null;
      if (nextHover !== hoveredId) {
        hoveredId = nextHover;
        scheduleFrame();
      } else if (connectMode && connectFrom !== null) {
        draw();
      }
      return;
    }
    const card = cards.find((item) => item.id === dragId);
    if (!card) return;
    const { width, height } = dimensions();
    card.x = Math.max(8, Math.min(width - 178, point.x - dragOffset.x));
    card.y = Math.max(8, Math.min(height - 98, point.y - dragOffset.y));
    card.targetX = card.x;
    card.targetY = card.y;
    draw();
  });

  function finishDrag() {
    if (dragId === null) return;
    const card = cards.find((item) => item.id === dragId);
    if (card) {
      const { width, height } = dimensions();
      card.targetX = Math.max(8, Math.min(width - 178, Math.round((card.x - 20) / gridStep) * gridStep + 20));
      card.targetY = Math.max(8, Math.min(height - 98, Math.round((card.y - 20) / gridStep) * gridStep + 20));
    }
    dragId = null;
    scheduleFrame();
  }

  canvas.addEventListener("pointerup", finishDrag);
  canvas.addEventListener("pointercancel", finishDrag);
  canvas.addEventListener("pointerleave", () => {
    pointerPoint = null;
    if (dragId === null && hoveredId !== null) {
      hoveredId = null;
      scheduleFrame();
    } else if (connectMode && connectFrom !== null) {
      draw();
    }
  });

  canvas.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && connectMode) {
      event.preventDefault();
      setConnectMode(false);
      return;
    }
    if (selectedId !== null && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      const card = cards.find((item) => item.id === selectedId);
      if (!card) return;
      event.preventDefault();
      const step = event.shiftKey ? 8 : gridStep;
      const { width, height } = dimensions();
      const baseX = typeof card.targetX === "number" ? card.targetX : card.x;
      const baseY = typeof card.targetY === "number" ? card.targetY : card.y;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      card.targetX = Math.max(8, Math.min(width - 178, baseX + dx));
      card.targetY = Math.max(8, Math.min(height - 98, baseY + dy));
      scheduleFrame();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedId !== null) {
      event.preventDefault();
      const index = cards.findIndex((card) => card.id === selectedId);
      if (index === -1) {
        selectedId = null;
        return;
      }
      cards.splice(index, 1);
      for (let linkIndex = links.length - 1; linkIndex >= 0; linkIndex--) {
        if (links[linkIndex].from === selectedId || links[linkIndex].to === selectedId) links.splice(linkIndex, 1);
      }
      selectedId = null;
      renderList();
      scheduleFrame();
    }
  });

  addButton.addEventListener("click", addCard);
  noteInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") addCard();
  });
  connectButton.addEventListener("click", () => {
    setConnectMode(!connectMode);
  });
  resetButton.addEventListener("click", () => {
    cards.splice(0, cards.length);
    links.splice(0, links.length);
    selectedId = null;
    hoveredId = null;
    setConnectMode(false);
    renderList();
    draw();
  });
  new ResizeObserver(resize).observe(canvas);
  resize();
  renderList();
}
