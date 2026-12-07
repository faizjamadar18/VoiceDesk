(() => {
  const ORDER = ["messages", "notes", "mail", "slack", "claude-code", "codex"];
  const APP_ICONS = {
    messages: "/logos/color/apps/whatsapp-tile.webp",
    notes: "/voicedesk-demo/assets/app-icons/notion.svg",
    mail: "/voicedesk-demo/assets/app-icons/gmail.svg",
    slack: "/voicedesk-demo/assets/app-icons/slack.webp",
    "claude-code": "/voicedesk-demo/assets/app-icons/claude.webp",
    codex: "/voicedesk-demo/assets/app-icons/codex.webp",
  };
  const CAPTIONS = {
    messages: {
      spoken: "oh and no onions um im like ten minutes out",
      landed: "Oh, and no onions. I'm 10 minutes out.",
    },
    notes: {
      spoken: "so sam runs the uh final qa pass on wednesday",
      landed: "Sam runs the final QA pass on Wednesday.",
    },
    mail: {
      spoken: "hi sarah um the new flow ships thursday if qa passes",
      landed: "Hi Sarah, the new flow ships Thursday if QA passes.",
    },
    slack: {
      spoken: "hey sam um the cart fix is on staging can you try it",
      landed: "Hey Sam, the cart fix is on staging. Can you try it?",
    },
    "claude-code": {
      spoken: "um now move the cart state into zustand",
      landed: "Now move the cart state into Zustand.",
    },
    codex: {
      spoken: "um add tests for the empty cart case",
      landed: "Add tests for the empty cart case.",
    },
  };

  // Timing tuned to the reference hero: ~250ms per spoken word, the finished
  // sentence lands in the app field just over a second later, then the deck
  // holds briefly before rotating.
  const WORD_MS = 250;
  const FINALIZE_AFTER = 600;
  const LAND_AFTER = 1200;
  const NEXT_AFTER = 2800;

  const stage = document.querySelector(".hero-stage");
  if (!stage) return;

  // Apply the pre-rendered WhatsApp front instantly. Without this the back
  // windows transition from their static markup into the deck arrangement,
  // which reads as a scatter the moment the section scrolls into view.
  stage.setAttribute("data-instant", "");
  const cards = {};
  stage.querySelectorAll(".hero-deck-card").forEach((card) => {
    cards[card.getAttribute("data-deck-app")] = card;
  });
  const caption = stage.querySelector(".hero-voice");
  const captionText = caption?.querySelector(".vd-scene-caption-text");
  const pill = stage.querySelector(".hero-pill");
  const orbImg = pill?.querySelector(".vd-app-orb img");
  const bars = pill
    ? Array.from(pill.querySelectorAll("div")).filter(
        (el) => typeof el.className === "string" && el.className.includes("w-[3px]")
      )
    : [];
  const baseBars = bars.map((bar) => parseFloat(bar.style.height) || 3.8);

  // Each app has one text field that receives the finished sentence.
  const fields = {};
  const findField = (card) => {
    if (!card) return null;
    const win = card.querySelector(".hero-deck-window:not([data-opening-window])") || card;
    const caret = win.querySelector(".scene-caret");
    const host = win.querySelector('[data-product="landed"]') || caret?.parentElement;
    if (!host) return null;
    return {
      host,
      caret: caret && host.contains(caret) ? caret : host.querySelector(".scene-caret"),
      placeholders: Array.from(host.querySelectorAll(".scene-placeholder")),
    };
  };
  ORDER.forEach((app) => {
    const field = findField(cards[app]);
    if (!field) return;
    field.host.setAttribute("data-product", "landed");
    if (app === "messages" && !field.placeholders.length) {
      const placeholder = document.createElement("span");
      placeholder.className = "scene-placeholder";
      placeholder.style.color = "var(--app-text-2, rgb(184,184,188))";
      placeholder.textContent = "Type a message";
      if (field.caret) field.caret.after(placeholder);
      else field.host.appendChild(placeholder);
      field.placeholders.push(placeholder);
    }
    fields[app] = field;
  });

  let phase = "landed";
  let frontIndex = 0;
  let running = false;

  // The deck is driven by chained timers. Tracking them lets the embedder
  // pause the loop off screen and restart it cleanly from WhatsApp on entry.
  const timers = new Set();
  const later = (fn, delay) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, delay);
    timers.add(id);
    return id;
  };
  const clearTimers = () => {
    timers.forEach((id) => clearTimeout(id));
    timers.clear();
  };

  const setPhase = (next) => {
    phase = next;
    pill?.setAttribute("data-phase", next);
    caption?.setAttribute("data-phase", next);
    if (next === "rest" || next === "landed") {
      bars.forEach((bar, i) => {
        bar.style.height = baseBars[i] + "px";
        bar.style.opacity = "0.68";
      });
    }
  };

  const setFront = (app) => {
    const styles = window.DECK_STYLES?.[app];
    if (!styles) return;
    if (orbImg && APP_ICONS[app]) orbImg.src = APP_ICONS[app];
    Object.entries(cards).forEach(([key, card]) => {
      const spot = styles[key];
      if (!spot) return;
      card.setAttribute("data-place", spot.place);
      card.setAttribute("style", spot.style);
      if (spot.place === 5) card.setAttribute("data-back", "true");
      else card.removeAttribute("data-back");
    });
  };

  const setLanded = (app, on) => {
    const field = fields[app];
    if (!field) return;
    const { host, caret, placeholders } = field;
    const existing = Array.from(host.querySelectorAll(".scene-landed-text"));
    existing.forEach((el) => el.remove());
    host.classList.remove("scene-land");

    if (!on) {
      placeholders.forEach((el) => {
        el.style.display = "";
      });
      return;
    }

    const text = document.createElement("span");
    text.className = "scene-landed-text";
    text.textContent = CAPTIONS[app].landed;
    if (caret) host.insertBefore(text, caret);
    else host.appendChild(text);

    placeholders.forEach((el) => {
      el.style.display = "none";
    });

    // Restart the landing spring and the blue wash on non-vivid windows.
    void host.offsetWidth;
    host.classList.add("scene-land");
  };

  const renderWords = (app) => {
    if (!captionText) return [];
    caption.removeAttribute("data-empty");
    const words = CAPTIONS[app].spoken.split(/\s+/);
    captionText.innerHTML = words
      .map((word) => {
        const filler = word === "um" || word === "uh" ? ' data-filler=""' : "";
        return `<span class="vd-scene-caption-word"${filler}>${word}</span>`;
      })
      .join(" ");
    return Array.from(captionText.querySelectorAll(".vd-scene-caption-word"));
  };

  const reveal = (app, words, index) => {
    if (index >= words.length) {
      // This runs one beat after the final word, so offsets are measured from here.
      const afterWord = WORD_MS;
      const landDelay = LAND_AFTER - afterWord;
      later(() => setPhase("finalizing"), FINALIZE_AFTER - afterWord);
      later(() => {
        setPhase("landed");
        setLanded(app, true);
      }, landDelay);
      later(() => play((frontIndex + 1) % ORDER.length), landDelay + NEXT_AFTER);
      return;
    }
    words[index].setAttribute("data-said", "");
    later(() => reveal(app, words, index + 1), WORD_MS);
  };

  const play = (index) => {
    running = true;
    const prev = ORDER[frontIndex];
    const app = ORDER[index];
    if (prev !== app) setLanded(prev, false);
    frontIndex = index;
    setFront(app);
    setLanded(app, false);
    later(() => {
      setPhase("rest");
      const words = renderWords(app);
      later(() => {
        setPhase("listening");
        reveal(app, words, 0);
      }, 500);
    }, 900);
  };

  const reset = () => {
    clearTimers();
    stage.setAttribute("data-instant", "");
    ORDER.forEach((app) => setLanded(app, false));
    frontIndex = 0;
    setFront("messages");
    setPhase("landed");
    caption?.setAttribute("data-empty", "");
    void stage.offsetHeight;
    requestAnimationFrame(() => stage.removeAttribute("data-instant"));
  };

  const restart = () => {
    reset();
    play(0);
  };

  const pause = () => {
    running = false;
    clearTimers();
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || data.type !== "voicedesk-dictation") return;
    if (data.action === "restart") restart();
    else if (data.action === "pause") pause();
  });

  // Embedded, the parent starts the loop when the section reaches the screen.
  // Opened on its own, the deck still runs without a parent to drive it.
  reset();
  if (window.parent === window) restart();

  let last = 0;
  const start = performance.now();
  const tick = (now) => {
    if (running && now - last >= 32) {
      last = now;
      const active = phase === "listening" || phase === "finalizing";
      const time = (now - start) / 1000;
      bars.forEach((bar, index) => {
        const level = active
          ? Math.max(
              0,
              Math.sin(time * 2.1 + index * 1.7) * 0.5 +
                Math.sin(time * 5.3 + index * 0.9) * 0.3 +
                Math.sin(time * 11.7 + index * 2.3) * 0.2
            )
          : 0;
        bar.style.height = (baseBars[index] + 10 * Math.pow(level, 1.5)).toFixed(2) + "px";
        bar.style.opacity = (0.68 + 0.24 * level).toFixed(3);
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();
