"use strict";

const finishStudyExit = exitStudy;
const linkedStudyMode = window.parent !== window && new URLSearchParams(location.search).has("linked");

function retreatKnowledgeCard() {
  if (knowledge.hidden || !layout.card) return Promise.resolve();

  const initialFraction = layout.card.visibleHeight / layout.card.height;
  if (!initialFraction) return Promise.resolve();
  const started = performance.now();

  return new Promise(resolve => {
    function closeFrame(now) {
      const progress = Math.min(1, (now - started) / 480);
      const card = layout.card;
      const visibleHeight = Math.round(card.height * initialFraction * (1 - progress ** 3));
      if (visibleHeight !== card.visibleHeight || progress === 1) {
        card.visibleHeight = visibleHeight;
        knowledge.style.setProperty("--card-covered", `${card.height - visibleHeight}px`);
        // The rim is part of the drawing and follows the actual lower edge.
        drawCard(layout.sheet);
      }
      if (progress === 1) resolve();
      else requestAnimationFrame(closeFrame);
    }
    requestAnimationFrame(closeFrame);
  });
}

async function retreatStudyPanels() {
  if (reducedMotion.matches) return;
  const current = getComputedStyle(playback).clipPath;
  const animation = playback.hidden ? null : playback.animate(
    [{clipPath: current === "none" ? "inset(0)" : current}, {clipPath: "inset(0 100% 0 0)"}],
    {duration: 540, easing: "ease-in", fill: "forwards"},
  );
  await Promise.allSettled([retreatKnowledgeCard(), animation?.finished]);
  return animation;
}

function returnStandaloneView(from, to) {
  if (reducedMotion.matches || (from.x === to.x && from.y === to.y && from.zoom === to.zoom)) return;
  const started = performance.now();
  function move(now) {
    if (lock) return;
    const progress = Math.min(1, (now - started) / 1800);
    const eased = progress * progress * (3 - 2 * progress);
    camera.x = from.x + (to.x - from.x) * eased;
    camera.y = from.y + (to.y - from.y) * eased;
    camera.zoom = from.zoom * (to.zoom / from.zoom) ** eased;
    draw();
    if (progress < 1) requestAnimationFrame(move);
  }
  move(started);
}

exitStudy = async function () {
  if (!lock || lock.exiting) return;
  lock.exiting = true;
  const departure = {...camera};
  const studyLayout = telescope.querySelector(".study");
  studyLayout.inert = true;
  if (typeof stopAudio === "function") stopAudio();
  if (typeof stopPlayback === "function") stopPlayback();
  if (typeof waveSound !== "undefined") {
    waveSound.enabled = false;
    waveSound.silence();
  }

  const animation = await retreatStudyPanels();
  studyLayout.inert = false;
  finishStudyExit();
  animation?.cancel();
  if (!linkedStudyMode) returnStandaloneView(departure, {...camera});
};

if (linkedStudyMode) {
  document.documentElement.classList.add("linked-study");
  window.linkedStudy = {
    exit: () => exitStudy(),
    get ready() { return Boolean(layout && scene); },
    start(pose,onExit) {
      if (!this.ready || lock) return false;
      Object.assign(camera,pose);
      const usualHome=homeRegion;
      // Use the entry viewport's crop, including its aspect-dependent field of view.
      homeRegion=main=>{
        const overview=cover(scene.width,scene.height,layout.map.width/layout.map.height);
        const reference=cover(scene.width,scene.height,276/178);
        return cover(Math.min(overview.width,reference.width)*.98,
          Math.min(overview.height,reference.height)*.98,main.width/main.height);
      };
      window.onLinkedStudyExit=()=>{
        window.onLinkedStudyExit=undefined;
        homeRegion=usualHome;
        onExit(window.linkedExitPose);
        window.linkedExitPose=undefined;
      };
      setLayout();
      enterStudy();
      if (!lock) {
        homeRegion=usualHome;
        window.onLinkedStudyExit=undefined;
        return false;
      }
      controls.style.visibility="hidden";
      view.tabIndex=-1;
      view.focus({preventScroll:true});
      return true;
    },
  };
}
