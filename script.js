const SIZE = 4;
const PAD = 10;   // 盤面の内側余白(px)
const GAP = 10;   // マス間隔(px)
const SAVE_KEY = "mergeGameSaveV1";
const BEST_KEY = "mergeGameHighScore";

let grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null)); // タイル {id, val, r, c, el} または null
let score = 0;
let highScore = 0;
let isGameOver = false;
let won = false;          // このゲームで2048に到達済みか
let animating = false;    // スライドアニメーション中は入力をロック
let snapshot = null;      // Undo用: 直前の {values, score, won}
let nextTileId = 1;
let cellSize = 0;

const boardElement = document.getElementById("game-board");
const scoreDisplay = document.getElementById("score-display");
const highScoreDisplay = document.getElementById("highscore-display");
const scorePop = document.getElementById("score-pop");
const gameOverScreen = document.getElementById("game-over-screen");
const winScreen = document.getElementById("win-screen");
const undoBtn = document.getElementById("undo-btn");

// === PURE LOGIC START ===
// 盤面(valuesではなくタイル参照)に対する移動計算。DOMに触れない純粋関数。
// 戻り値: { moved, gained, moves: [{tile, toR, toC}], merges: [{target, source}], resultGrid }
// マージ先タイルには pendingVal（確定後の値）がセットされる。確定時に val へ反映すること。
function computeMove(gridState, direction) {
    const lines = [];
    if (direction === "Left" || direction === "Right") {
        for (let r = 0; r < SIZE; r++) {
            const line = [];
            for (let i = 0; i < SIZE; i++) line.push([r, direction === "Left" ? i : SIZE - 1 - i]);
            lines.push(line);
        }
    } else {
        for (let c = 0; c < SIZE; c++) {
            const line = [];
            for (let i = 0; i < SIZE; i++) line.push([direction === "Up" ? i : SIZE - 1 - i, c]);
            lines.push(line);
        }
    }

    const resultGrid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    const moves = [];
    const merges = [];
    let gained = 0;
    let moved = false;

    for (const line of lines) {
        const tilesInLine = [];
        for (const [r, c] of line) {
            if (gridState[r][c] !== null) tilesInLine.push(gridState[r][c]);
        }
        let slot = 0;
        let lastPlaced = null;
        let lastMerged = false;
        for (const tile of tilesInLine) {
            if (lastPlaced !== null && !lastMerged && lastPlaced.val === tile.val) {
                const [tr, tc] = line[slot - 1];
                merges.push({ target: lastPlaced, source: tile });
                moves.push({ tile: tile, toR: tr, toC: tc });
                lastPlaced.pendingVal = lastPlaced.val * 2;
                gained += lastPlaced.pendingVal;
                lastMerged = true;
                moved = true;
            } else {
                const [tr, tc] = line[slot];
                resultGrid[tr][tc] = tile;
                moves.push({ tile: tile, toR: tr, toC: tc });
                if (tile.r !== tr || tile.c !== tc) moved = true;
                lastPlaced = tile;
                lastMerged = false;
                slot++;
            }
        }
    }
    return { moved: moved, gained: gained, moves: moves, merges: merges, resultGrid: resultGrid };
}

// 値だけの盤面から「動ける手があるか」を判定する
function hasAnyMove(values) {
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            if (values[r][c] === 0) return true;
            if (c < SIZE - 1 && values[r][c] === values[r][c + 1]) return true;
            if (r < SIZE - 1 && values[r][c] === values[r + 1][c]) return true;
        }
    }
    return false;
}
// === PURE LOGIC END ===

function valuesGrid() {
    return grid.map(row => row.map(t => (t ? t.val : 0)));
}

// ---- レイアウト ----
function layout() {
    const w = boardElement.clientWidth;
    cellSize = (w - PAD * 2 - GAP * (SIZE - 1)) / SIZE;
    // 背景マスを敷く
    if (boardElement.querySelectorAll(".cell-bg").length === 0) {
        for (let r = 0; r < SIZE; r++) {
            for (let c = 0; c < SIZE; c++) {
                const bg = document.createElement("div");
                bg.className = "cell-bg";
                boardElement.appendChild(bg);
            }
        }
    }
    boardElement.querySelectorAll(".cell-bg").forEach((bg, i) => {
        const r = Math.floor(i / SIZE), c = i % SIZE;
        bg.style.width = cellSize + "px";
        bg.style.height = cellSize + "px";
        bg.style.transform = `translate(${PAD + c * (cellSize + GAP)}px, ${PAD + r * (cellSize + GAP)}px)`;
    });
    // 既存タイルを再配置（リサイズ時はアニメーションなし）
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            const t = grid[r] ? grid[r][c] : null;
            if (t) positionTile(t, false);
        }
    }
    // マージで消える途中のタイルなど grid 外のタイルも含め全要素を対象にする
    boardElement.querySelectorAll(".tile").forEach(el => {
        el.style.width = cellSize + "px";
        el.style.height = cellSize + "px";
    });
}

function positionTile(tile, animate) {
    if (!animate) tile.el.classList.add("no-anim");
    tile.el.style.width = cellSize + "px";
    tile.el.style.height = cellSize + "px";
    tile.el.style.transform = `translate(${PAD + tile.c * (cellSize + GAP)}px, ${PAD + tile.r * (cellSize + GAP)}px)`;
    if (!animate) {
        // 次フレームでクラスを外し、以降の移動でアニメーションさせる
        requestAnimationFrame(() => tile.el.classList.remove("no-anim"));
    }
}

function refreshTileFace(tile) {
    tile.el.textContent = tile.val > 0 ? tile.val : "";
    tile.el.setAttribute("data-val", tile.val);
    tile.el.classList.toggle("tile-super", tile.val > 8192);
}

function createTile(r, c, val, appear) {
    const el = document.createElement("div");
    el.className = "tile" + (appear ? " appear" : "");
    const tile = { id: nextTileId++, val: val, r: r, c: c, el: el };
    refreshTileFace(tile);
    boardElement.appendChild(el);
    positionTile(tile, false);
    if (appear) setTimeout(() => el.classList.remove("appear"), 300);
    return tile;
}

function removeTile(tile) {
    if (tile.el && tile.el.parentNode) tile.el.parentNode.removeChild(tile.el);
}

// ---- ゲーム状態 ----
function loadHighScore() {
    const saved = localStorage.getItem(BEST_KEY);
    highScore = saved ? parseInt(saved) : 0;
    highScoreDisplay.textContent = highScore;
}

function addScore(points) {
    score += points;
    scoreDisplay.textContent = score;
    if (score > highScore) {
        highScore = score;
        highScoreDisplay.textContent = highScore;
        localStorage.setItem(BEST_KEY, highScore);
    }
    if (points > 0) {
        scorePop.textContent = "+" + points;
        scorePop.classList.remove("show");
        void scorePop.offsetWidth; // アニメーション再起動
        scorePop.classList.add("show");
    }
}

function saveGame() {
    const data = { values: valuesGrid(), score: score, won: won, over: isGameOver };
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
}

function clearSave() {
    localStorage.removeItem(SAVE_KEY);
}

function updateUndoBtn() {
    undoBtn.disabled = !snapshot;
}

function buildFromValues(values) {
    // 既存タイル要素を全て破棄して作り直す
    boardElement.querySelectorAll(".tile").forEach(el => el.remove());
    grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            if (values[r][c] > 0) grid[r][c] = createTile(r, c, values[r][c], false);
        }
    }
}

function spawnNumber() {
    const emptyCells = [];
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            if (grid[r][c] === null) emptyCells.push({ r, c });
        }
    }
    if (emptyCells.length === 0) return;
    const cell = emptyCells[Math.floor(Math.random() * emptyCells.length)];
    grid[cell.r][cell.c] = createTile(cell.r, cell.c, Math.random() < 0.9 ? 2 : 4, true);
}

// 初期化（New Game）
function initGame() {
    gameOverScreen.classList.remove("active");
    winScreen.classList.remove("active");
    isGameOver = false;
    won = false;
    animating = false;
    snapshot = null;
    score = 0;
    scoreDisplay.textContent = score;
    buildFromValues(Array.from({ length: SIZE }, () => Array(SIZE).fill(0)));
    spawnNumber();
    spawnNumber();
    updateUndoBtn();
    saveGame();
}

// セーブデータがあれば復元、なければ新規開始
function startGame() {
    loadHighScore();
    layout();
    let restored = false;
    try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) {
            const data = JSON.parse(raw);
            if (data && data.values && data.values.some(row => row.some(v => v > 0))) {
                score = data.score || 0;
                won = !!data.won;
                isGameOver = !!data.over;
                scoreDisplay.textContent = score;
                buildFromValues(data.values);
                if (isGameOver) gameOverScreen.classList.add("active");
                restored = true;
            }
        }
    } catch (e) {
        restored = false;
    }
    if (!restored) initGame();
    updateUndoBtn();
}

// ---- 移動 ----
function move(direction) {
    if (isGameOver || animating) return;
    if (winScreen.classList.contains("active")) return;

    const res = computeMove(grid, direction);
    if (!res.moved) return;

    // Undo用に移動前の状態を保存
    snapshot = { values: valuesGrid(), score: score, won: won };

    animating = true;
    updateUndoBtn();

    // マージされる側のタイルは対象タイルの上に重ねて滑らせる
    const sources = new Set(res.merges.map(m => m.source));
    for (const m of res.moves) {
        m.tile.r = m.toR;
        m.tile.c = m.toC;
        m.tile.el.style.zIndex = sources.has(m.tile) ? 10 : 1;
        positionTile(m.tile, true);
    }
    grid = res.resultGrid;

    setTimeout(() => finalizeMove(res), 130);
}

function finalizeMove(res) {
    // マージ確定: 取り込まれるタイルを消し、対象タイルの値を更新してポップさせる
    for (const m of res.merges) {
        removeTile(m.source);
        m.target.val = m.target.pendingVal;
        delete m.target.pendingVal;
        m.target.el.style.zIndex = 2;
        refreshTileFace(m.target);
        m.target.el.classList.remove("pop");
        void m.target.el.offsetWidth;
        m.target.el.classList.add("pop");
        setTimeout(() => m.target.el.classList.remove("pop"), 220);
    }
    if (res.gained > 0) addScore(res.gained);

    spawnNumber();

    // 2048到達（初回のみクリア表示）
    if (!won && grid.some(row => row.some(t => t && t.val >= 2048))) {
        won = true;
        winScreen.classList.add("active");
    }

    checkGameOver();
    saveGame();
    animating = false;
    updateUndoBtn();
}

function keepGoing() {
    winScreen.classList.remove("active");
    saveGame();
    // クリア表示中に詰んでいた場合はここでゲームオーバーを表示
    if (isGameOver) gameOverScreen.classList.add("active");
}

function checkGameOver() {
    if (hasAnyMove(valuesGrid())) return;
    isGameOver = true;
    if (!winScreen.classList.contains("active")) {
        gameOverScreen.classList.add("active");
    }
}

function undoMove() {
    if (animating || !snapshot) return;
    const s = snapshot;
    snapshot = null;
    score = s.score;
    scoreDisplay.textContent = score;
    won = s.won;
    isGameOver = false;
    gameOverScreen.classList.remove("active");
    winScreen.classList.remove("active");
    buildFromValues(s.values);
    updateUndoBtn();
    saveGame();
}

window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        move(e.key.replace("Arrow", ""));
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoMove();
    } else if (e.key.toLowerCase() === "u") {
        undoMove();
    }
});

let touchStartX = 0;
let touchStartY = 0;

boardElement.addEventListener("touchstart", (e) => {
    touchStartX = e.changedTouches[0].screenX;
    touchStartY = e.changedTouches[0].screenY;
});

boardElement.addEventListener("touchend", (e) => {
    let touchEndX = e.changedTouches[0].screenX;
    let touchEndY = e.changedTouches[0].screenY;
    handleSwipe(touchStartX, touchStartY, touchEndX, touchEndY);
});

function handleSwipe(startX, startY, endX, endY) {
    let dx = endX - startX;
    let dy = endY - startY;
    let absDx = Math.abs(dx);
    let absDy = Math.abs(dy);

    if (Math.max(absDx, absDy) < 30) return;

    if (absDx > absDy) {
        move(dx > 0 ? "Right" : "Left");
    } else {
        move(dy > 0 ? "Down" : "Up");
    }
}

window.addEventListener("resize", layout);

startGame();
