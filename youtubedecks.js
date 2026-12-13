// ==UserScript==
// @name         Youtubedecks
// @namespace    https://github.com/rknb/Youtubedecks
// @version      34
// @description  Adds a continuous playback speed slider (rate = 2^x) and reset button below YouTube videos. Enforces preservespitch = false.
// @author       Gemini and I
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const DEFAULT_X = 0;
    const MIN_X = -1.414;
    const MAX_X = 1.414;
    const STEP_X = 'any';
    const DEFAULT_RATE = 1.00;
    const CONTAINER_ID = 'tm-yt-speed-controller';

    let currentX = DEFAULT_X;
    let currentRate = Math.pow(2, currentX);
    let activeVideo = null;
    let videoListenerController = null;
    let loopStart = null;
    let loopEnd = null;
    let loopEnabled = false;

    function computeRateFromX(x) {
        const clampedX = Math.min(MAX_X, Math.max(MIN_X, x));
        return Math.pow(2, clampedX);
    }

    function computeXFromRate(rate) {
        if (!Number.isFinite(rate) || rate <= 0) return DEFAULT_X;
        const rawX = Math.log2(rate);
        return Math.min(MAX_X, Math.max(MIN_X, rawX));
    }

    // 1. Inject CSS cleanly via <style> tag
    function injectStyles() {
        if (document.getElementById('tm-yt-speed-styles')) return;

        const style = document.createElement('style');
        style.id = 'tm-yt-speed-styles';
        style.textContent = `
            #${CONTAINER_ID} {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 8px 14px;
                margin: 8px 0;
                border-radius: 12px;
                background-color: var(--yt-spec-badge-chip-background, rgba(255, 255, 255, 0.1));
                color: var(--yt-spec-text-primary, #f1f1f1);
                font-family: "Roboto", "Arial", sans-serif;
                font-size: 13px;
                font-weight: 500;
                box-sizing: border-box;
                width: 100%;
                z-index: 100;
            }

            html:not([dark]) #${CONTAINER_ID} {
                background-color: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.05));
                color: var(--yt-spec-text-primary, #0f0f0f);
            }

            #${CONTAINER_ID} label {
                white-space: nowrap;
                user-select: none;
            }

            #${CONTAINER_ID} input[type="range"] {
                flex: 1;
                cursor: pointer;
                accent-color: var(--yt-spec-call-to-action, #3ea6ff);
                height: 4px;
                margin: 0;
            }

            #${CONTAINER_ID} .tm-speed-value {
                min-width: 118px;
                text-align: right;
                font-variant-numeric: tabular-nums;
                font-weight: 600;
                white-space: nowrap;
            }

            #${CONTAINER_ID} .tm-loop-display {
                min-width: 120px;
                text-align: right;
                font-variant-numeric: tabular-nums;
                font-weight: 600;
                white-space: nowrap;
            }

            #${CONTAINER_ID} button {
                padding: 5px 12px;
                border: none;
                border-radius: 18px;
                background-color: var(--yt-spec-static-brand-red, #cc0000);
                color: #ffffff;
                font-family: inherit;
                font-size: 12px;
                font-weight: 500;
                cursor: pointer;
                white-space: nowrap;
                transition: opacity 0.15s ease, transform 0.1s ease;
            }

            #${CONTAINER_ID} button:hover {
                opacity: 0.88;
            }

            #${CONTAINER_ID} button:active {
                transform: scale(0.96);
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    // 2. Enforce playbackRate and preservesPitch = false
    function applyVideoSettings(video, rate = currentRate) {
        if (!video) return;

        if (video.preservesPitch !== false) {
            video.preservesPitch = false;
        }
        // Fallback properties for older/non-standard implementations
        if ('mozPreservesPitch' in video && video.mozPreservesPitch !== false) {
            video.mozPreservesPitch = false;
        }

        if (Math.abs(video.playbackRate - rate) > 0.0001) {
            video.playbackRate = rate;
        }
    }

    // 2.1. Enforce loop functionality
    function enforceLoop(video) {

        if (!video || !loopEnabled) return;
        if (loopStart === null || loopEnd === null) return;
        if (!Number.isFinite(loopStart) || !Number.isFinite(loopEnd)) return;
        if (loopEnd <= loopStart) return;

        const cTime = video.currentTime;
        if (cTime >= loopEnd || cTime < loopStart) {
            video.currentTime = loopStart;
        }
}

    // 3. Synchronize UI elements with currentX and currentRate. This is just for playbackRate UI
    function updateUI(x, rate) {
        const container = document.getElementById(CONTAINER_ID);
        if (!container) return;

        const slider = container.querySelector('input[type="range"]');
        const display = container.querySelector('.tm-speed-value');

        if (slider) slider.value = String(x);
        if (display) display.textContent = `${currentRate.toFixed(3)}`;
    }
    // 3.1. UI elements to do with looping
    function updateLoopUI() {
        const container = document.getElementById(CONTAINER_ID);
        if (!container) return;

        const display = container.querySelector('.tm-loop-display');

        if (display) display.textContent = `${loopStart.toFixed(2)}-${loopEnd.toFixed(2)} ${loopEnabled ? 'ON' : 'OFF'}`;
    }
    // 4. Build the control bar DOM
    function createControlBar() {
        const container = document.createElement('div');
        container.id = CONTAINER_ID;

        const label = document.createElement('label');
        label.htmlFor = 'tm-yt-speed-slider';
        label.textContent = '';

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.id = 'tm-yt-speed-slider';
        slider.min = String(MIN_X);
        slider.max = String(MAX_X);
        slider.step = STEP_X;
        slider.value = String(currentX);

        const valueDisplay = document.createElement('span');
        valueDisplay.className = 'tm-speed-value';
        valueDisplay.textContent = `${currentRate.toFixed(3)}`;

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.textContent = 'Reset';

        slider.addEventListener('input', (e) => {
            const parsedX = parseFloat(e.target.value);
            if (Number.isNaN(parsedX)) return;

            currentX = parsedX;
            currentRate = computeRateFromX(currentX);
            valueDisplay.textContent = `${currentRate.toFixed(3)}`;

            const video = getMainVideo();
            if (video) {
                applyVideoSettings(video, currentRate);
            }
        });

        resetBtn.addEventListener('click', () => {
            currentX = DEFAULT_X;
            currentRate = DEFAULT_RATE;
            updateUI(currentX, currentRate);

            const video = getMainVideo();
            if (video) {
                applyVideoSettings(video, currentRate);
            }
        });

        //the loop buttons!
        const loopA = document.createElement('button');
        loopA.type = 'button';
        loopA.textContent = 'Start(A)';
        const loopB = document.createElement('button');
        loopB.type = 'button';
        loopB.textContent = 'End(B)';
        const loopDisplay = document.createElement('span');
        loopDisplay.className = 'tm-loop-display';
        loopDisplay.textContent = 'OFF';

        loopA.addEventListener('click', () => {
            const video = getMainVideo();
            const cTime = video.currentTime;
            if (video) {
                loopStart = cTime;
                if (cTime < loopEnd) {
                    //ok
                } else {
                    loopEnd = 0;
                    loopEnabled = false;
                }
            }
            updateLoopUI();
        });

        loopB.addEventListener('click', () => {
            const video = getMainVideo();
            const cTime = video.currentTime;
            if (video) {
                loopEnd = cTime;
                if (cTime > loopStart) {
                    loopEnabled = true;
                } else {
                    loopStart = 0;
                    loopEnabled = false;
                }
            }
            updateLoopUI();
        });

        //container.append(loopA, loopB, loopDisplay, slider, valueDisplay, resetBtn);
        container.append(slider, valueDisplay, resetBtn);
        return container;
    }

    // 5. Find the primary HTML5 <video> element
    function getMainVideo() {
        return (
            document.querySelector('ytd-watch-flexy video.html5-main-video') ||
            document.querySelector('#movie_player video') ||
            document.querySelector('video')
        );
    }

    // 6. Attach listeners to ensure YouTube never resets pitch or rate silently
    function bindVideoEvents(video) {
        if (!video || video === activeVideo) return;

        if (videoListenerController) {
            videoListenerController.abort();
        }

        activeVideo = video;
        videoListenerController = new AbortController();
        const { signal } = videoListenerController;

        // Immediately enforce pitch & rate upon discovery
        applyVideoSettings(video, currentRate);
        //enforceLoop(video);

        // Re-enforce when a new video stream loads or starts playing
        ['loadedmetadata', 'play', 'playing', 'emptied'].forEach((evt) => {
            video.addEventListener(
                evt,
                () => {
                    applyVideoSettings(video, currentRate);
                    //enforceLoop(video);
                },
                { signal }
            );
        });

        // Enforce A-B loop boundaries continuously during playback
       /*video.addEventListener(
            'timeupdate',
            () => {
                enforceLoop(video);
            },
            { signal }
        );*/

        // Keep slider in sync if changed via YouTube's built-in gear menu or hotkeys (< / >)
        video.addEventListener(
            'ratechange',
            () => {
                if (video.preservesPitch !== false) {
                    video.preservesPitch = false;
                }
                if (Math.abs(video.playbackRate - currentRate) > 0.001) {
                    currentRate = video.playbackRate;
                    currentX = computeXFromRate(currentRate);
                    updateUI(currentX, currentRate);
                }
            },
            { signal }
        );
    }

    // 7. Inject the control bar directly below the video player
    function mountController() {
        const video = getMainVideo();
        if (video) {
            bindVideoEvents(video);
        }

        if (!location.pathname.startsWith('/watch')) return;

        const targetAnchor =
            document.querySelector('ytd-watch-flexy #below') ||
            document.querySelector('ytd-watch-flexy #above-the-fold') ||
            document.querySelector('#player');

        if (!targetAnchor) return;

        let existing = document.getElementById(CONTAINER_ID);
        if (!existing) {
            existing = createControlBar();
            targetAnchor.prepend(existing);
        } else if (existing.parentElement !== targetAnchor) {
            targetAnchor.prepend(existing);
        }
    }

    // 8. Initialize & observe SPA navigation + dynamic DOM mutations
    function init() {
        injectStyles();
        mountController();

        window.addEventListener('yt-navigate-finish', mountController);
        window.addEventListener('yt-page-data-updated', mountController);

        let scheduled = false;
        const observer = new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                mountController();
            });
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
        });
    }

    if (document.body) {
        init();
    } else {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    }
})();
