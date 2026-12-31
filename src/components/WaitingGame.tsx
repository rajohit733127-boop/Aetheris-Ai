import React, { useEffect, useRef, useState } from 'react';
import { Gamepad2, RotateCcw, Sparkles, Trophy, X } from 'lucide-react';

interface WaitingGameProps {
  compact?: boolean;
  onDismiss?: () => void;
}

interface FallingOrb {
  id: number;
  x: number;
  y: number;
  speed: number;
  kind: 'star' | 'gem' | 'spark';
  radius: number;
}

const BEST_SCORE_KEY = 'aetheris-star-catch-best';
const ARENA_HEIGHT = 152;
const PADDLE_WIDTH = 64;
const PADDLE_HEIGHT = 12;

export const WaitingGame: React.FC<WaitingGameProps> = ({
  compact = false,
  onDismiss,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(BEST_SCORE_KEY) || 0);
      return Number.isFinite(saved) && saved > 0 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [combo, setCombo] = useState(0);
  const [lives, setLives] = useState(3);
  const [gameOver, setGameOver] = useState(false);

  const stateRef = useRef({
    paddleX: 160,
    width: 340,
    orbs: [] as FallingOrb[],
    nextId: 1,
    spawnTimer: 0,
    score: 0,
    combo: 0,
    lives: 3,
    gameOver: false,
    leftHeld: false,
    rightHeld: false,
    flash: 0,
    flashColor: '#38bdf8',
  });

  const bestRef = useRef(bestScore);
  bestRef.current = bestScore;

  const resetGame = () => {
    const s = stateRef.current;
    s.orbs = [];
    s.spawnTimer = 0.2;
    s.score = 0;
    s.combo = 0;
    s.lives = 3;
    s.gameOver = false;
    s.flash = 0;
    setScore(0);
    setCombo(0);
    setLives(3);
    setGameOver(false);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(220, Math.floor(rect.width));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = ARENA_HEIGHT * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${ARENA_HEIGHT}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stateRef.current.width = width;
      stateRef.current.paddleX = Math.min(
        Math.max(stateRef.current.paddleX, PADDLE_WIDTH / 2),
        width - PADDLE_WIDTH / 2,
      );
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') stateRef.current.leftHeld = true;
      if (e.key === 'ArrowRight') stateRef.current.rightHeld = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') stateRef.current.leftHeld = false;
      if (e.key === 'ArrowRight') stateRef.current.rightHeld = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      const s = stateRef.current;
      const w = s.width;
      const h = ARENA_HEIGHT;

      // Keyboard paddle glide
      const moveSpeed = 300;
      if (s.leftHeld) s.paddleX -= moveSpeed * dt;
      if (s.rightHeld) s.paddleX += moveSpeed * dt;
      s.paddleX = Math.min(Math.max(s.paddleX, PADDLE_WIDTH / 2 + 4), w - PADDLE_WIDTH / 2 - 4);

      if (!s.gameOver) {
        s.spawnTimer -= dt;
        if (s.spawnTimer <= 0) {
          const roll = Math.random();
          const kind: FallingOrb['kind'] =
            roll < 0.2 ? 'spark' : roll > 0.8 ? 'gem' : 'star';
          s.orbs.push({
            id: s.nextId++,
            x: 16 + Math.random() * Math.max(10, w - 32),
            y: -12,
            speed: (kind === 'gem' ? 115 : kind === 'spark' ? 105 : 88) + Math.min(s.score * 1.4, 80),
            kind,
            radius: kind === 'gem' ? 7 : kind === 'spark' ? 7.5 : 6.5,
          });
          s.spawnTimer = Math.max(0.42, 0.92 - Math.min(s.score * 0.012, 0.44));
        }

        const paddleY = h - 22;
        const remaining: FallingOrb[] = [];
        for (const orb of s.orbs) {
          orb.y += orb.speed * dt;
          const hitX = Math.abs(orb.x - s.paddleX) <= PADDLE_WIDTH / 2 + orb.radius * 0.7;
          const hitY = orb.y + orb.radius >= paddleY && orb.y - orb.radius <= paddleY + PADDLE_HEIGHT;

          if (hitX && hitY) {
            if (orb.kind === 'spark') {
              s.lives -= 1;
              s.combo = 0;
              s.flash = 1;
              s.flashColor = '#f43f5e';
              setLives(s.lives);
              setCombo(0);
              if (s.lives <= 0) {
                s.gameOver = true;
                setGameOver(true);
              }
            } else {
              const pts = orb.kind === 'gem' ? 3 : 1;
              s.combo += 1;
              s.score += pts + (s.combo >= 5 ? 1 : 0);
              s.flash = 0.8;
              s.flashColor = orb.kind === 'gem' ? '#a78bfa' : '#38bdf8';
              setScore(s.score);
              setCombo(s.combo);
              if (s.score > bestRef.current) {
                bestRef.current = s.score;
                setBestScore(s.score);
                try {
                  localStorage.setItem(BEST_SCORE_KEY, String(s.score));
                } catch {
                  // ignore storage limits
                }
              }
            }
            continue;
          }

          if (orb.y - orb.radius < h + 10) {
            remaining.push(orb);
          }
        }
        s.orbs = remaining;
      }

      if (s.flash > 0) {
        s.flash = Math.max(0, s.flash - dt * 3.5);
      }

      // Draw cosmic arena
      ctx.clearRect(0, 0, w, h);
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#070d1f');
      bg.addColorStop(1, '#0d1935');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle starfield dots
      ctx.fillStyle = 'rgba(186, 230, 253, 0.28)';
      for (let i = 0; i < 18; i++) {
        const sx = ((i * 67) % w);
        const sy = ((i * 37 + now * 0.012) % h);
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }

      if (s.flash > 0.02) {
        ctx.fillStyle =
          s.flashColor === '#f43f5e'
            ? `rgba(244, 63, 94, ${s.flash * 0.16})`
            : s.flashColor === '#a78bfa'
              ? `rgba(167, 139, 250, ${s.flash * 0.14})`
              : `rgba(56, 189, 248, ${s.flash * 0.12})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Draw falling orbs
      for (const orb of s.orbs) {
        ctx.save();
        ctx.translate(orb.x, orb.y);
        if (orb.kind === 'star') {
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 12;
          ctx.fillStyle = '#7dd3fc';
          ctx.beginPath();
          ctx.arc(0, 0, orb.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(-2, -2, orb.radius * 0.35, 0, Math.PI * 2);
          ctx.fill();
        } else if (orb.kind === 'gem') {
          ctx.shadowColor = '#a78bfa';
          ctx.shadowBlur = 14;
          ctx.fillStyle = '#c4b5fd';
          ctx.beginPath();
          ctx.moveTo(0, -orb.radius - 2);
          ctx.lineTo(orb.radius, 0);
          ctx.lineTo(0, orb.radius + 2);
          ctx.lineTo(-orb.radius, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.shadowColor = '#f43f5e';
          ctx.shadowBlur = 12;
          ctx.fillStyle = '#fb7185';
          ctx.beginPath();
          ctx.moveTo(0, -orb.radius);
          ctx.lineTo(orb.radius, orb.radius);
          ctx.lineTo(-orb.radius, orb.radius);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // Draw sleek glowing paddle
      const px = s.paddleX - PADDLE_WIDTH / 2;
      const py = h - 22;
      ctx.save();
      ctx.shadowColor = '#3b82f6';
      ctx.shadowBlur = 14;
      const pg = ctx.createLinearGradient(px, py, px + PADDLE_WIDTH, py);
      pg.addColorStop(0, '#38bdf8');
      pg.addColorStop(0.5, '#3b82f6');
      pg.addColorStop(1, '#8b5cf6');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.roundRect(px, py, PADDLE_WIDTH, PADDLE_HEIGHT, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.roundRect(px + 8, py + 2, PADDLE_WIDTH - 16, 3, 2);
      ctx.fill();
      ctx.restore();

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const updatePointerX = (clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = clientX - rect.left;
    stateRef.current.paddleX = Math.min(
      Math.max(x, PADDLE_WIDTH / 2 + 4),
      stateRef.current.width - PADDLE_WIDTH / 2 - 4,
    );
  };

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-[#3B82F6]/25 bg-[#070d1f] text-white shadow-[0_12px_32px_rgba(37,99,235,0.22)] ${
        compact ? 'mt-2' : 'mt-3'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0b1630]/90 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-1.5 font-display font-semibold text-sky-200">
          <Gamepad2 className="h-3.5 w-3.5 text-sky-400" />
          <span>Star Catch</span>
          {combo >= 3 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/25 px-1.5 py-0.5 text-[10px] font-bold text-violet-200">
              <Sparkles className="h-2.5 w-2.5" />
              {combo}x
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 tabular-nums text-slate-200">
          <span>
            Score <strong className="text-sky-300">{score}</strong>
          </span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <Trophy className="h-3 w-3 text-amber-300" />
            {bestScore}
          </span>
          <span aria-label={`${lives} lives left`} className="tracking-tight text-rose-400">
            {'♥'.repeat(Math.max(0, lives))}
            <span className="opacity-25">{'♥'.repeat(Math.max(0, 3 - lives))}</span>
          </span>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Hide mini-game"
              className="rounded p-0.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div ref={containerRef} className="relative select-none touch-none">
        <canvas
          ref={canvasRef}
          onMouseMove={(e) => updatePointerX(e.clientX)}
          onTouchMove={(e) => {
            if (e.touches[0]) updatePointerX(e.touches[0].clientX);
          }}
          className="block w-full cursor-ew-resize"
          aria-label="Star Catch mini-game arena. Move mouse, touch, or use left and right arrow keys to catch blue stars and violet gems while dodging red sparks."
        />
        {gameOver && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#040712]/78 backdrop-blur-[2px]">
            <p className="font-display text-sm font-bold text-white">
              Game Over · Score {score}
            </p>
            <button
              type="button"
              onClick={resetGame}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white shadow-md transition-transform hover:scale-105 active:scale-95"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Play Again
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-white/10 bg-[#0b1630]/75 px-3 py-1 text-[10px] text-slate-400">
        <span>Catch stars (+1) &amp; gems (+3), dodge red sparks</span>
        <span className="hidden sm:inline">Move mouse, touch, or ← → keys</span>
      </div>
    </div>
  );
};
