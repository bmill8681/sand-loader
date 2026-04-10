"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import styles from "./LoadingGame.module.scss";

interface LoadingGameProps {
  onGameCompleted: () => void;
  onGameFadedIn: () => void;
  onNiceAppeared: () => void;
}

interface Position {
  x: number;
  y: number;
}

interface Shovel {
  x: number;
  y: number;
  vy: number;
  isActive: boolean;
  isDragging: boolean;
  lastX: number;
  lastY: number;
  collectedSand: number; // Sand particles on the scoop
  sandParticles: Array<{ relativeX: number; relativeY: number }>; // Individual sand particles on scoop
}

interface Bucket {
  x: number;
  y: number;
  vy: number;
  isActive: boolean;
  isFalling: boolean;
  hasLanded: boolean;
}

// Cellular automata approach for sand simulation
const CELL_SIZE = 3; // Size of each grid cell in pixels
const SAND = 1;
const EMPTY = 0;

export default function LoadingGame({
  onGameFadedIn,
  onGameCompleted,
  onNiceAppeared,
}: LoadingGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gamePhase, setGamePhase] = useState<
    "fade-in" | "dropping" | "playing" | "completed" | "fade-out"
  >("fade-in");

  // Grid for cellular automata
  const gridRef = useRef<Uint8Array | null>(null);
  const nextGridRef = useRef<Uint8Array | null>(null);
  const gridWidthRef = useRef(0);
  const gridHeightRef = useRef(0);
  const animationFrameRef = useRef<number | undefined>(undefined);
  const sandDropperRef = useRef(0); // For spawning sand
  const lastSpawnFrameRef = useRef(0); // Track when sand last spawned

  // Simple shovel state
  const [shovel, setShovel] = useState<Shovel>({
    x: 0,
    y: -100, // Start above screen
    vy: 0,
    isActive: false,
    isDragging: false,
    lastX: 0,
    lastY: -100,
    collectedSand: 0,
    sandParticles: [],
  });

  const [bucket, setBucket] = useState<Bucket>({
    x: 0,
    y: -100, // Start above screen
    vy: 0,
    isActive: false,
    isFalling: false,
    hasLanded: false,
  });

  const [showNiceText, setShowNiceText] = useState(false);
  const [bucketFull, setBucketFull] = useState(false);

  // Audio for sand displacement
  const sandSoundRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const lastSoundTimeRef = useRef<number>(0);
  const audioLoadedRef = useRef<boolean>(false);
  const activeAudioSourcesRef = useRef<
    Set<AudioBufferSourceNode | HTMLAudioElement>
  >(new Set());
  const staggerIndexRef = useRef<number>(0);

  // Ref for immediate position updates during render
  const currentShovelRef = useRef<Shovel>({
    x: 0,
    y: -100,
    vy: 0,
    isActive: false,
    isDragging: false,
    lastX: 0,
    lastY: -100,
    collectedSand: 0,
    sandParticles: [],
  });

  const currentBucketRef = useRef<Bucket>({
    x: 0,
    y: -100,
    vy: 0,
    isActive: false,
    isFalling: false,
    hasLanded: false,
  });

  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  const [windowDimensions, setWindowDimensions] = useState({
    width: typeof window !== "undefined" ? window.innerWidth : 800,
    height: typeof window !== "undefined" ? window.innerHeight : 600,
  });

  const SAND_LEVEL = windowDimensions.height * 0.4; // 40vh

  // Initialize/resize grid for cellular automata
  const initializeGrid = (
    width: number,
    height: number,
    preserveSand: boolean = false,
  ) => {
    const gridWidth = Math.floor(width / CELL_SIZE);
    const gridHeight = Math.floor(height / CELL_SIZE);

    const oldGrid = preserveSand ? gridRef.current : null;
    const oldWidth = gridWidthRef.current;
    const oldHeight = gridHeightRef.current;

    gridWidthRef.current = gridWidth;
    gridHeightRef.current = gridHeight;

    // Create new grid arrays
    const newGrid = new Uint8Array(gridWidth * gridHeight);
    const newNextGrid = new Uint8Array(gridWidth * gridHeight);

    // Fill with empty space
    newGrid.fill(EMPTY);
    newNextGrid.fill(EMPTY);

    // Copy existing sand if preserving and grids exist
    if (preserveSand && oldGrid && oldWidth > 0 && oldHeight > 0) {
      for (let y = 0; y < Math.min(oldHeight, gridHeight); y++) {
        for (let x = 0; x < Math.min(oldWidth, gridWidth); x++) {
          const oldIndex = y * oldWidth + x;
          const newIndex = y * gridWidth + x;
          if (oldGrid[oldIndex] === SAND) {
            newGrid[newIndex] = SAND;
          }
        }
      }
    }

    gridRef.current = newGrid;
    nextGridRef.current = newNextGrid;
  };

  // Initialize grid on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    initializeGrid(windowDimensions.width, windowDimensions.height, false);
  }, []);

  // Handle window resize
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleResize = () => {
      const newDimensions = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      setWindowDimensions(newDimensions);

      // Re-initialize grid with new dimensions, preserving existing sand
      initializeGrid(newDimensions.width, newDimensions.height, true);
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Get/set grid functions
  const getCell = (grid: Uint8Array, x: number, y: number): number => {
    if (
      x < 0 ||
      x >= gridWidthRef.current ||
      y < 0 ||
      y >= gridHeightRef.current
    ) {
      return SAND; // Treat out-of-bounds as solid
    }
    return grid[y * gridWidthRef.current + x];
  };

  const setCell = (
    grid: Uint8Array,
    x: number,
    y: number,
    value: number,
  ): void => {
    if (
      x < 0 ||
      x >= gridWidthRef.current ||
      y < 0 ||
      y >= gridHeightRef.current
    )
      return;
    grid[y * gridWidthRef.current + x] = value;
  };

  // Sand spawning during filling phase
  const spawnSand = () => {
    if (!gridRef.current) return;

    const spawnCount = 800; // 10x more sand particles per frame
    const startY = 0;
    const centerX = gridWidthRef.current / 2;
    let sandSpawned = false;

    for (let i = 0; i < spawnCount; i++) {
      // Generate normal distribution using Box-Muller transform approximation
      // Sum of uniform random values approximates normal distribution
      let gaussian = 0;
      for (let j = 0; j < 6; j++) {
        gaussian += Math.random();
      }
      gaussian = (gaussian - 3) / 3; // Normalize to roughly [-1, 1]

      // Apply standard deviation and center around middle of screen
      const standardDeviation = gridWidthRef.current * 0.45; // 45% of width as std dev (3x wider)
      const x = Math.round(centerX + gaussian * standardDeviation);

      // Clamp to grid bounds
      const clampedX = Math.max(0, Math.min(gridWidthRef.current - 1, x));

      if (getCell(gridRef.current, clampedX, startY) === EMPTY) {
        setCell(gridRef.current, clampedX, startY, SAND);
        sandSpawned = true;
      }
    }

    // Track when sand was last spawned
    if (sandSpawned) {
      lastSpawnFrameRef.current = sandDropperRef.current;
      playSandSound(); // Play sound when sand is initially spawned
    }
  };

  // Initialize sand displacement audio
  useEffect(() => {
    // Create Web Audio Context for precise audio control
    const initAudio = async () => {
      try {
        const context = new (
          window.AudioContext || (window as any).webkitAudioContext
        )();
        audioContextRef.current = context;

        // Fetch and decode audio file
        const response = await fetch("/sandsound.mp3");
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await context.decodeAudioData(arrayBuffer);

        audioBufferRef.current = audioBuffer;
        audioLoadedRef.current = true;
      } catch (error) {
        console.warn("Failed to load sand audio:", error);
        // Fallback to regular HTML5 audio
        const sandAudio = new Audio("/sandsound.mp3");
        sandAudio.volume = 0.4;
        sandAudio.loop = false;
        sandAudio.preload = "auto";
        sandSoundRef.current = sandAudio;

        const handleCanPlayThrough = () => {
          audioLoadedRef.current = true;
        };
        sandAudio.addEventListener("canplaythrough", handleCanPlayThrough);
        sandAudio.load();
      }
    };

    initAudio();

    return () => {
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      if (sandSoundRef.current) {
        sandSoundRef.current = null;
      }
      audioBufferRef.current = null;
      audioLoadedRef.current = false;
      activeAudioSourcesRef.current.clear();
    };
  }, []);

  // Play sand displacement sound with staggered delays for overlapping audio
  const playSandSound = () => {
    const now = Date.now();
    if (now - lastSoundTimeRef.current > 100 && audioLoadedRef.current) {
      // Slightly longer throttle for staggered system
      lastSoundTimeRef.current = now;

      // Limit to 3 concurrent audio sources
      if (activeAudioSourcesRef.current.size >= 3) {
        return; // Skip if already at limit
      }

      // Calculate staggered delay (0ms, 333ms, 666ms cycle)
      const staggerDelay = (staggerIndexRef.current % 3) * 333;
      staggerIndexRef.current++;

      // Use setTimeout to delay the audio playback
      setTimeout(() => {
        // Check again if we're still under the limit after delay
        if (activeAudioSourcesRef.current.size >= 3) {
          return;
        }

        // Use Web Audio API if available
        if (audioContextRef.current && audioBufferRef.current) {
          try {
            const context = audioContextRef.current;
            const source = context.createBufferSource();
            const gainNode = context.createGain();

            source.buffer = audioBufferRef.current;
            source.connect(gainNode);
            gainNode.connect(context.destination);

            // Track this source
            activeAudioSourcesRef.current.add(source);

            // Set initial volume
            gainNode.gain.setValueAtTime(0.4, context.currentTime);

            // Fade out after 1 second
            const fadeStartTime = context.currentTime + 1.0;
            const fadeEndTime = fadeStartTime + 0.2; // 200ms fade out
            gainNode.gain.setValueAtTime(0.4, fadeStartTime);
            gainNode.gain.linearRampToValueAtTime(0, fadeEndTime);

            // Clean up when source ends
            source.onended = () => {
              activeAudioSourcesRef.current.delete(source);
            };

            // Stop the source after fade completes
            source.start(0);
            source.stop(fadeEndTime + 0.1);

            return;
          } catch (error) {
            console.warn(
              "Web Audio playback failed, falling back to HTML5 audio:",
              error,
            );
          }
        }

        // Fallback to HTML5 audio
        if (sandSoundRef.current) {
          const audioClone =
            sandSoundRef.current.cloneNode() as HTMLAudioElement;
          audioClone.volume = 0.4;

          // Track this audio element
          activeAudioSourcesRef.current.add(audioClone);

          audioClone.play().catch(() => {});

          // Fade out after 1 second using HTML5 audio
          setTimeout(() => {
            const fadeInterval = setInterval(() => {
              if (audioClone.volume > 0.05) {
                audioClone.volume = Math.max(0, audioClone.volume - 0.1);
              } else {
                audioClone.pause();
                clearInterval(fadeInterval);
                // Clean up tracking
                activeAudioSourcesRef.current.delete(audioClone);
              }
            }, 20); // Fade over ~200ms
          }, 1000);
        }
      }, staggerDelay);
    }
  };

  // Check if bucket is visually full
  const checkBucketFullness = () => {
    if (!gridRef.current || bucketFull) return false;

    const bucketCenterX = Math.floor(
      (windowDimensions.width * 0.9) / CELL_SIZE,
    ); // 10% from right
    const bucketTopY = Math.floor((windowDimensions.height - 110) / CELL_SIZE);
    const bucketBottomY = Math.floor(
      (windowDimensions.height - 30) / CELL_SIZE,
    ); // Check top 80% of bucket

    let sandCount = 0;
    let totalSpaces = 0;

    // Count sand in bucket area
    for (let y = bucketTopY + 5; y <= bucketBottomY; y++) {
      for (let x = bucketCenterX - 5; x <= bucketCenterX + 5; x++) {
        if (
          x >= 0 &&
          x < gridWidthRef.current &&
          y >= 0 &&
          y < gridHeightRef.current
        ) {
          totalSpaces++;
          if (getCell(gridRef.current, x, y) === SAND) {
            sandCount++;
          }
        }
      }
    }

    // Bucket is full if 75% of the space contains sand
    const fillPercentage = sandCount / totalSpaces;
    return fillPercentage >= 0.75;
  };

  // Check if a position is inside the bucket
  const isInsideBucket = (x: number, y: number) => {
    if (!windowDimensions) return false;

    const bucketCenterX = windowDimensions.width * 0.9; // 10% from right
    const bucketTopY = windowDimensions.height - 110;
    const bucketBottomY = windowDimensions.height - 10;

    // Convert world coordinates to grid coordinates
    const worldX = x * CELL_SIZE;
    const worldY = y * CELL_SIZE;

    return (
      worldX >= bucketCenterX - 20 && // Left edge of bucket
      worldX <= bucketCenterX + 20 && // Right edge of bucket
      worldY >= bucketTopY && // Top of bucket
      worldY <= bucketBottomY
    ); // Bottom of bucket
  };

  // Check if a position hits bucket walls (should block movement)
  const hitsBucketWall = (x: number, y: number) => {
    if (!windowDimensions) return false;

    const bucketCenterX = Math.floor(
      (windowDimensions.width * 0.9) / CELL_SIZE,
    ); // 10% from right
    const bucketLeftWall = bucketCenterX - 6; // Left wall position
    const bucketRightWall = bucketCenterX + 6; // Right wall position
    const bucketTopY = Math.floor((windowDimensions.height - 110) / CELL_SIZE);
    const bucketBottomY = Math.floor(
      (windowDimensions.height - 10) / CELL_SIZE,
    );

    // Check if position is at bucket wall locations
    const atBucketHeight = y >= bucketTopY && y <= bucketBottomY;
    const isLeftWall = x === bucketLeftWall && atBucketHeight;
    const isRightWall = x === bucketRightWall && atBucketHeight;
    const isBottomWall =
      y === bucketBottomY && x >= bucketLeftWall && x <= bucketRightWall;

    return isLeftWall || isRightWall || isBottomWall;
  };

  // Check if position is valid (not hitting bucket walls or out of bounds)
  const isValidPosition = (x: number, y: number) => {
    if (
      x < 0 ||
      x >= gridWidthRef.current ||
      y < 0 ||
      y >= gridHeightRef.current
    ) {
      return false;
    }

    // Block movement if it would hit bucket walls
    if (hitsBucketWall(x, y)) {
      return false;
    }

    if (!gridRef.current) {
      return false;
    }

    return getCell(gridRef.current, x, y) === EMPTY;
  };

  // Cellular automata sand physics
  const updateSandPhysics = () => {
    if (!gridRef.current || !nextGridRef.current) return;

    // Copy current grid to next grid
    nextGridRef.current.set(gridRef.current);
    let sandMoved = false;

    // Update sand cells using cellular automata rules with aggressive settling
    for (let y = gridHeightRef.current - 2; y >= 0; y--) {
      for (let x = 0; x < gridWidthRef.current; x++) {
        if (getCell(gridRef.current, x, y) === SAND) {
          // Check support conditions
          const hasFloorBelow = getCell(gridRef.current, x, y + 1) === SAND;
          const hasLeftSupport =
            getCell(gridRef.current, x - 1, y + 1) === SAND;
          const hasRightSupport =
            getCell(gridRef.current, x + 1, y + 1) === SAND;
          const atBottom = y >= gridHeightRef.current - 3; // Even more sensitive bottom area

          // Sand is stable if it has any diagonal support OR is near bottom
          const hasAnySupport =
            hasFloorBelow || hasLeftSupport || hasRightSupport || atBottom;

          // Try to fall straight down (always allowed but check bucket walls)
          if (isValidPosition(x, y + 1)) {
            const newY = y + 1;

            setCell(nextGridRef.current, x, y, EMPTY);
            setCell(nextGridRef.current, x, newY, SAND);
            sandMoved = true;
          }
          // Try to fall diagonally left (much reduced if has support, blocked by bucket walls)
          else if (
            isValidPosition(x - 1, y + 1) &&
            Math.random() < (hasAnySupport ? 0.05 : 0.7)
          ) {
            setCell(nextGridRef.current, x, y, EMPTY);
            setCell(nextGridRef.current, x - 1, y + 1, SAND);
            sandMoved = true;
          }
          // Try to fall diagonally right (much reduced if has support, blocked by bucket walls)
          else if (
            isValidPosition(x + 1, y + 1) &&
            Math.random() < (hasAnySupport ? 0.05 : 0.7)
          ) {
            setCell(nextGridRef.current, x, y, EMPTY);
            setCell(nextGridRef.current, x + 1, y + 1, SAND);
            sandMoved = true;
          }
          // Horizontal spreading only for completely unsupported sand (blocked by bucket walls)
          else if (!hasAnySupport && !atBottom && Math.random() < 0.01) {
            const direction = Math.random() < 0.5 ? -1 : 1;
            if (isValidPosition(x + direction, y)) {
              setCell(nextGridRef.current, x, y, EMPTY);
              setCell(nextGridRef.current, x + direction, y, SAND);
              sandMoved = true;
            }
          }
        }
      }
    }

    // Swap grids (double buffering)
    const temp = gridRef.current;
    gridRef.current = nextGridRef.current;
    nextGridRef.current = temp;

    // Play sound if sand moved during physics simulation
    if (sandMoved) {
      playSandSound();
    }
  };

  // Render the grid to canvas
  const renderGrid = (ctx: CanvasRenderingContext2D) => {
    if (!gridRef.current) return;

    // Use ImageData for fast pixel manipulation
    const imageData = ctx.createImageData(
      gridWidthRef.current * CELL_SIZE,
      gridHeightRef.current * CELL_SIZE,
    );
    const data = imageData.data;

    for (let y = 0; y < gridHeightRef.current; y++) {
      for (let x = 0; x < gridWidthRef.current; x++) {
        const cell = getCell(gridRef.current, x, y);

        if (cell === SAND) {
          // Draw sand cells as golden yellow
          for (let dy = 0; dy < CELL_SIZE; dy++) {
            for (let dx = 0; dx < CELL_SIZE; dx++) {
              const pixelX = x * CELL_SIZE + dx;
              const pixelY = y * CELL_SIZE + dy;
              const index =
                (pixelY * gridWidthRef.current * CELL_SIZE + pixelX) * 4;

              if (index < data.length) {
                data[index] = 255; // R
                data[index + 1] = 215; // G
                data[index + 2] = 0; // B (FFD700 = golden yellow)
                data[index + 3] = 255; // A
              }
            }
          }
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
  };

  // Animation loop for cellular automata sand simulation
  useEffect(() => {
    const animate = () => {
      if (
        (gamePhase === "dropping" ||
          gamePhase === "playing" ||
          gamePhase === "completed" ||
          gamePhase === "fade-out") &&
        canvasRef.current
      ) {
        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        sandDropperRef.current++;

        // Clear canvas
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Spawn sand during dropping phase
        if (gamePhase === "dropping") {
          if (
            sandDropperRef.current % 2 === 0 &&
            sandDropperRef.current < 200
          ) {
            // Stop spawning after 200 frames (~3.3 seconds)
            spawnSand();
          }

          // Spawn shovel MUCH later to allow sand to form a proper mound
          if (sandDropperRef.current === 350 && !shovel.isActive) {
            const newShovel = {
              x: windowDimensions.width / 2,
              y: -60, // Start above viewport
              vy: 0,
              isActive: true,
              isDragging: false,
              lastX: windowDimensions.width / 2,
              lastY: -60,
              collectedSand: 0,
              sandParticles: [],
            };
            setShovel(newShovel);
            currentShovelRef.current = newShovel;
          }

          // Spawn bucket using same frame timing as shovel
          if (sandDropperRef.current === 350 && !bucket.isActive) {
            const bucketX = windowDimensions.width * 0.9; // Position at 10% from right (90% from left)
            const newBucket = {
              x: bucketX,
              y: -120, // Start higher to account for taller bucket
              vy: 0, // Start with zero velocity like shovel
              isActive: true,
              isFalling: true,
              hasLanded: false,
            };
            setBucket(newBucket);
            currentBucketRef.current = newBucket;
          }
        }

        // Update bucket physics
        const updateBucketPhysics = () => {
          if (!bucket.isActive || bucket.hasLanded) return;

          const bucketGridX = Math.floor(bucket.x / CELL_SIZE);
          const bucketGridY = Math.floor((bucket.y + 100) / CELL_SIZE); // Bottom of 100px tall bucket

          // Check if bucket has hit the ground or sand
          let hasHitSomething = false;

          // Check ground collision (bucket is now 100px tall)
          if (bucket.y + 100 >= windowDimensions.height - 10) {
            hasHitSomething = true;
          }

          // Check sand collision - check multiple points across bucket width
          if (gridRef.current) {
            for (let dx = -3; dx <= 3; dx++) {
              // Wider check for 40px bucket
              const checkX = bucketGridX + dx;
              if (
                checkX >= 0 &&
                checkX < gridWidthRef.current &&
                bucketGridY >= 0 &&
                bucketGridY < gridHeightRef.current &&
                getCell(gridRef.current, checkX, bucketGridY) === SAND
              ) {
                hasHitSomething = true;
                break;
              }
            }
          }

          if (hasHitSomething) {
            // Land the bucket
            const landedBucket = {
              ...bucket,
              vy: 0,
              isFalling: false,
              hasLanded: true,
              y:
                hasHitSomething &&
                bucket.y + 100 >= windowDimensions.height - 10
                  ? windowDimensions.height - 110 // Ground level for 100px bucket
                  : bucket.y, // Current position if hit sand
            };
            setBucket(landedBucket);
            currentBucketRef.current = landedBucket;
          } else {
            // Continue falling
            const newVy = Math.min(bucket.vy + 0.3, 8); // Gravity with terminal velocity
            const newBucket = {
              ...bucket,
              y: bucket.y + newVy,
              vy: newVy,
            };
            setBucket(newBucket);
            currentBucketRef.current = newBucket;
          }
        };
        if (
          currentShovelRef.current.isActive &&
          !currentShovelRef.current.isDragging
        ) {
          let newY = currentShovelRef.current.y;
          let newVy = currentShovelRef.current.vy;

          // Apply gravity similar to sand particles
          newVy += 0.3;
          newY += newVy;

          // Check collision with sand grid
          if (gridRef.current && newY > 0) {
            const shovelGridX = Math.floor(
              currentShovelRef.current.x / CELL_SIZE,
            );
            const shovelBottomY = Math.floor((newY + 12) / CELL_SIZE); // Check bottom of horizontal spoon bowl

            // Make sure we're within grid bounds
            if (
              shovelGridX >= 0 &&
              shovelGridX < gridWidthRef.current &&
              shovelBottomY >= 0 &&
              shovelBottomY < gridHeightRef.current
            ) {
              // Check if shovel bottom would collide with sand
              if (
                getCell(gridRef.current, shovelGridX, shovelBottomY) === SAND
              ) {
                // Find the topmost sand pixel at this X position
                let surfaceY = shovelBottomY;
                while (
                  surfaceY > 0 &&
                  surfaceY < gridHeightRef.current &&
                  getCell(gridRef.current, shovelGridX, surfaceY - 1) === SAND
                ) {
                  surfaceY--;
                }

                // Position shovel to rest on top of sand surface
                const landingY = Math.max(0, surfaceY * CELL_SIZE - 12); // Minus horizontal spoon bowl height
                newY = landingY;
                newVy = 0;
              }
            }
          }

          // Fallback: don't fall below screen
          if (newY > windowDimensions.height - 25) {
            newY = windowDimensions.height - 25;
            newVy = 0;
          }

          const newShovel = {
            ...currentShovelRef.current,
            y: newY,
            vy: newVy,
            lastX: currentShovelRef.current.x,
            lastY: currentShovelRef.current.y,
          };

          // Check for horizontal movement and displace sand
          const horizontalMovement = Math.abs(newShovel.x - newShovel.lastX);
          if (horizontalMovement > 0.5) {
            displaceSandAroundShovel(newShovel);
          }

          currentShovelRef.current = newShovel;
          setShovel(newShovel);
        }

        // Update sand physics using cellular automata (3x speed)
        updateSandPhysics();
        updateSandPhysics();
        updateSandPhysics();

        // Check if bucket is full (only during playing phase)
        if (gamePhase === "playing" && !bucketFull && checkBucketFullness()) {
          setBucketFull(true);
          setShowNiceText(true);
          setGamePhase("completed");
          onNiceAppeared(); // Trigger video to start playing

          // Hide "Nice!" text after 3 seconds and start fade out
          setTimeout(() => {
            setShowNiceText(false);
            setGamePhase("fade-out");

            // Complete fade out after 3 seconds
            setTimeout(() => {
              onGameCompleted(); // Notify parent to show next page
            }, 3000);
          }, 3000);
        }

        // Update bucket physics
        updateBucketPhysics();

        // Render the sand grid
        renderGrid(ctx);

        // Render bucket first (so it appears behind shovel if they overlap)
        // Position bucket at 10% from right side of screen
        if (bucket.isActive) {
          // Only render bucket when it's active
          const bucketX = windowDimensions.width * 0.9; // 10% from right
          const bucketY = windowDimensions.height - 110; // 100px bucket height + 10px margin

          // Draw bucket body (40px wide, 100px tall)
          ctx.fillStyle = "rgba(128, 128, 128, 0.6)"; // Translucent grey
          ctx.strokeStyle = "#404040"; // Dark grey border
          ctx.lineWidth = 2;
          ctx.fillRect(bucketX - 20, bucketY, 40, 100); // 40px wide, 100px tall
          ctx.strokeRect(bucketX - 20, bucketY, 40, 100);

          // Draw bucket rim
          ctx.fillStyle = "rgba(64, 64, 64, 0.8)"; // Slightly darker rim
          ctx.fillRect(bucketX - 22, bucketY - 3, 44, 6); // Rim extends 2px on each side
          ctx.strokeRect(bucketX - 22, bucketY - 3, 44, 6);

          // Draw bucket handle
          ctx.strokeStyle = "#404040";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(bucketX + 25, bucketY + 20, 12, -Math.PI / 3, Math.PI / 3);
          ctx.stroke();
        } // End bucket rendering

        // Render scoop shape
        const currentShovel = currentShovelRef.current;
        if (currentShovel.isActive) {
          ctx.save();

          // Draw horizontal wooden handle
          ctx.fillStyle = "#8B4513"; // Brown
          ctx.strokeStyle = "#654321";
          ctx.lineWidth = 2;
          ctx.fillRect(currentShovel.x + 15, currentShovel.y - 3, 40, 6); // Horizontal handle
          ctx.strokeRect(currentShovel.x + 15, currentShovel.y - 3, 40, 6);

          // Draw horizontal spoon bowl (wide, shallow oval)
          ctx.fillStyle = "#C0C0C0"; // Silver/metal color
          ctx.strokeStyle = "#808080";
          ctx.lineWidth = 2;

          // Create horizontal spoon bowl using ellipse
          ctx.beginPath();
          ctx.ellipse(
            currentShovel.x - 5,
            currentShovel.y,
            20,
            12,
            0,
            0,
            2 * Math.PI,
          ); // Wide horizontal oval
          ctx.fill();
          ctx.stroke();

          // Add inner shadow/depth to make it look concave
          ctx.fillStyle = "#A0A0A0"; // Darker shade for depth
          ctx.beginPath();
          ctx.ellipse(
            currentShovel.x - 5,
            currentShovel.y,
            16,
            9,
            0,
            0,
            2 * Math.PI,
          ); // Smaller inner oval
          ctx.fill();

          // Draw collected sand particles on spoon if any - render each individual grain with mounding
          if (currentShovel.sandParticles.length > 0) {
            ctx.fillStyle = "#FFD700"; // Gold sand color

            // Sort particles by Y position to draw bottom particles first for natural stacking
            const sortedParticles = [...currentShovel.sandParticles].sort(
              (a, b) => a.relativeY - b.relativeY,
            );

            for (const particle of sortedParticles) {
              const worldX = currentShovel.x + particle.relativeX;
              const worldY = currentShovel.y + particle.relativeY;

              // Draw individual sand grain
              ctx.fillRect(worldX, worldY, CELL_SIZE, CELL_SIZE);
            }

            // Add mound highlight/shadow for visual depth
            if (currentShovel.sandParticles.length > 10) {
              ctx.fillStyle = "rgba(255, 215, 0, 0.3)"; // Semi-transparent gold
              const bowlX = currentShovel.x - 10;
              const bowlY = currentShovel.y - 2;
              const moundSize = Math.min(
                16,
                currentShovel.sandParticles.length / 15,
              );
              ctx.beginPath();
              ctx.ellipse(
                bowlX,
                bowlY,
                moundSize,
                moundSize * 0.6,
                0,
                0,
                2 * Math.PI,
              );
              ctx.fill();
            }
          }

          // Debug center point
          ctx.fillStyle = "#0000FF";
          ctx.beginPath();
          ctx.arc(currentShovel.x, currentShovel.y, 3, 0, Math.PI * 2);
          ctx.fill();

          ctx.restore();
        }

        // Draw \"NICE!\" text if bucket is complete
        if (showNiceText) {
          ctx.fillStyle = "#FFD700"; // Gold color
          ctx.strokeStyle = "#FF6B35"; // Orange outline
          ctx.lineWidth = 4;
          ctx.font = "bold 72px Arial";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";

          const centerX = windowDimensions.width / 2;
          const centerY = windowDimensions.height / 2;

          // Draw text outline
          ctx.strokeText("NICE!", centerX, centerY);
          // Draw text fill
          ctx.fillText("NICE!", centerX, centerY);
        }
      }

      animationFrameRef.current = requestAnimationFrame(animate);
    };

    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [gamePhase]);

  // Sand displacement function with scoop collection
  const displaceSandAroundShovel = (shovelState: Shovel) => {
    if (!gridRef.current || shovelState.y <= 0) return;

    const shovelGridX = Math.floor(shovelState.x / CELL_SIZE);
    const shovelGridY = Math.floor(shovelState.y / CELL_SIZE);
    const shovelRadius = 8; // Interaction radius in grid cells

    // Collect all sand particles that need to be displaced or collected
    const sandToDisplace = [];
    const newSandParticles = [...shovelState.sandParticles];

    for (let dy = -shovelRadius; dy <= shovelRadius; dy++) {
      for (let dx = -shovelRadius; dx <= shovelRadius; dx++) {
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance <= shovelRadius) {
          const targetX = shovelGridX + dx;
          const targetY = shovelGridY + dy;

          // Check bounds and if sand exists
          if (
            targetX >= 0 &&
            targetX < gridWidthRef.current &&
            targetY >= 0 &&
            targetY < gridHeightRef.current &&
            getCell(gridRef.current, targetX, targetY) === SAND
          ) {
            // Skip sand that's in the bucket - it should be protected
            if (isInsideBucket(targetX, targetY)) {
              continue; // Don't displace or collect sand that's already in the bucket
            }

            // Sand in the horizontal spoon bowl area gets collected
            const spoonBowlX = shovelGridX - 1; // Bowl is to the left of center
            const spoonBowlY = shovelGridY; // Bowl is at center Y
            const distanceFromBowl = Math.sqrt(
              Math.pow((targetX - spoonBowlX) * 0.6, 2) +
                Math.pow(targetY - spoonBowlY, 2),
            ); // Horizontal elliptical distance

            if (
              distanceFromBowl <= 5 &&
              dx > -6 &&
              dx < 4 &&
              dy > -3 &&
              dy < 3 &&
              shovelState.sandParticles.length < 360
            ) {
              setCell(gridRef.current, targetX, targetY, EMPTY);

              // Add sand particle with relative position to scoop, creating mound effect
              const baseRelativeX = targetX * CELL_SIZE - shovelState.x;
              const baseRelativeY = targetY * CELL_SIZE - shovelState.y;

              // Create mound by stacking particles in the bowl area
              const bowlCenterX = -10; // Bowl is to the left of scoop center
              const bowlCenterY = 0; // Bowl is at scoop center height

              // Calculate how many particles are already in this area for stacking
              const nearbyParticles = newSandParticles.filter(
                (p) =>
                  Math.abs(p.relativeX - bowlCenterX) < 15 &&
                  Math.abs(p.relativeY - bowlCenterY) < 8,
              );

              // Stack height based on nearby particles
              const stackHeight =
                Math.floor(nearbyParticles.length / 4) * CELL_SIZE;

              // Adjust position to create mound - particles gravitate toward bowl center and stack up
              const moundRelativeX =
                bowlCenterX +
                (baseRelativeX - bowlCenterX) * 0.6 +
                (Math.random() - 0.5) * 4;
              const moundRelativeY =
                bowlCenterY +
                (baseRelativeY - bowlCenterY) * 0.4 -
                stackHeight +
                (Math.random() - 0.5) * 2;

              newSandParticles.push({
                relativeX: moundRelativeX,
                relativeY: moundRelativeY,
              });
            }
            // Other sand gets displaced
            else {
              sandToDisplace.push({
                x: targetX,
                y: targetY,
                distance: distance,
                pushDirection: { x: dx, y: dy },
              });
            }
          }
        }
      }
    }

    // Update sand particles if any were collected
    if (newSandParticles.length > shovelState.sandParticles.length) {
      const newShovel = {
        ...shovelState,
        collectedSand: newSandParticles.length,
        sandParticles: newSandParticles,
      };
      currentShovelRef.current = newShovel;
      setShovel(newShovel);
    }

    for (let dy = -shovelRadius; dy <= shovelRadius; dy++) {
      for (let dx = -shovelRadius; dx <= shovelRadius; dx++) {
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance <= shovelRadius) {
          const targetX = shovelGridX + dx;
          const targetY = shovelGridY + dy;

          // Check bounds and if sand exists
          if (
            targetX >= 0 &&
            targetX < gridWidthRef.current &&
            targetY >= 0 &&
            targetY < gridHeightRef.current &&
            getCell(gridRef.current, targetX, targetY) === SAND
          ) {
            // Skip sand that's in the bucket - it should be protected
            if (isInsideBucket(targetX, targetY)) {
              continue; // Don't displace sand that's already in the bucket
            }

            sandToDisplace.push({
              x: targetX,
              y: targetY,
              distance: distance,
              pushDirection: { x: dx, y: dy },
            });
          }
        }
      }
    }

    // Displace each sand particle to a new location
    let sandWasDisplaced = false;
    for (const sand of sandToDisplace) {
      let sandPlaced = false;
      let newX = sand.x;
      let newY = sand.y;

      // Calculate displacement based on distance from shovel center
      const pushStrength = Math.max(
        1,
        Math.floor(shovelRadius - sand.distance + 1),
      );

      // Try to place sand in direction away from shovel
      for (let attempt = 0; attempt < 8 && !sandPlaced; attempt++) {
        const pushX =
          Math.sign(sand.pushDirection.x) * (pushStrength + attempt);
        const pushY =
          Math.max(0, Math.sign(sand.pushDirection.y)) *
          Math.floor(attempt / 2); // Prefer horizontal/downward movement

        newX = sand.x + pushX;
        newY = sand.y + pushY;

        // Ensure new position is in bounds and empty
        if (
          newX >= 0 &&
          newX < gridWidthRef.current &&
          newY >= 0 &&
          newY < gridHeightRef.current &&
          getCell(gridRef.current, newX, newY) === EMPTY
        ) {
          // Clear original position only after finding valid new position
          setCell(gridRef.current, sand.x, sand.y, EMPTY);
          setCell(gridRef.current, newX, newY, SAND);
          sandPlaced = true;
          sandWasDisplaced = true;
          break;
        }
      }

      // If horizontal placement failed, try vertical drop
      if (!sandPlaced) {
        for (
          let fallY = sand.y + 1;
          fallY < gridHeightRef.current && !sandPlaced;
          fallY++
        ) {
          if (getCell(gridRef.current, sand.x, fallY) === EMPTY) {
            setCell(gridRef.current, sand.x, sand.y, EMPTY);
            setCell(gridRef.current, sand.x, fallY, SAND);
            sandPlaced = true;
            sandWasDisplaced = true;
            break;
          }
        }
      }

      // If all placement attempts failed, try nearby empty spots in expanding radius
      if (!sandPlaced) {
        for (let radius = 1; radius <= 10 && !sandPlaced; radius++) {
          for (let dy = -radius; dy <= radius && !sandPlaced; dy++) {
            for (let dx = -radius; dx <= radius && !sandPlaced; dx++) {
              if (Math.abs(dx) === radius || Math.abs(dy) === radius) {
                // Only check perimeter
                newX = sand.x + dx;
                newY = sand.y + dy;

                if (
                  newX >= 0 &&
                  newX < gridWidthRef.current &&
                  newY >= 0 &&
                  newY < gridHeightRef.current &&
                  getCell(gridRef.current, newX, newY) === EMPTY
                ) {
                  setCell(gridRef.current, sand.x, sand.y, EMPTY);
                  setCell(gridRef.current, newX, newY, SAND);
                  sandPlaced = true;
                  break;
                }
              }
            }
          }
        }
      }

      // If still not placed, keep sand in original position (no removal)
      if (!sandPlaced) {
        // Just keep sand in place
      }
    }

    // Play sound if sand was displaced
    if (sandWasDisplaced) {
      playSandSound();
    }
  };

  // Mouse interaction handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!currentShovelRef.current.isActive) return;

    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Check if clicking near horizontal spoon (bowl or handle)
    const distance = Math.sqrt(
      Math.pow(x - currentShovelRef.current.x, 2) +
        Math.pow(y - currentShovelRef.current.y, 2),
    );

    if (distance < 100) {
      // Larger click radius for horizontal spoon
      const newShovel = {
        ...currentShovelRef.current,
        isDragging: true,
        vy: 0,
        lastX: currentShovelRef.current.x,
        lastY: currentShovelRef.current.y,
      };
      currentShovelRef.current = newShovel;
      setShovel(newShovel);
      setDragOffset({
        x: x - currentShovelRef.current.x,
        y: y - currentShovelRef.current.y,
      });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!currentShovelRef.current.isDragging) return;

    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Update shovel position to follow cursor (with offset)
    const newShovel = {
      ...currentShovelRef.current,
      x: Math.max(35, Math.min(windowDimensions.width - 35, x - dragOffset.x)),
      y: Math.max(15, Math.min(windowDimensions.height - 25, y - dragOffset.y)),
      vy: 0, // Stop falling when dragging
      lastX: currentShovelRef.current.x,
      lastY: currentShovelRef.current.y,
    };

    // Apply sand displacement when dragging
    displaceSandAroundShovel(newShovel);

    // Shake off collected sand if moving too fast or moving quickly vertically
    const movementSpeed = Math.sqrt(
      Math.pow(newShovel.x - newShovel.lastX, 2) +
        Math.pow(newShovel.y - newShovel.lastY, 2),
    );
    const verticalSpeed = Math.abs(newShovel.y - newShovel.lastY);
    const horizontalSpeed = Math.abs(newShovel.x - newShovel.lastX);

    // Spill sand if moving too fast overall OR if moving quickly vertically
    const shouldSpill = movementSpeed > 40 || verticalSpeed > 15; // Lower threshold for vertical movement

    if (shouldSpill && currentShovelRef.current.sandParticles.length > 0) {
      // Calculate spill amount based on movement type
      let spillCount;
      if (verticalSpeed > 15) {
        // More aggressive spillage for vertical movement
        spillCount = Math.ceil(
          currentShovelRef.current.sandParticles.length * (verticalSpeed / 80),
        );
      } else {
        // Regular spillage for general fast movement
        spillCount = Math.ceil(
          currentShovelRef.current.sandParticles.length * (movementSpeed / 150),
        );
      }

      // Cap spillage to prevent emptying all at once
      spillCount = Math.min(
        spillCount,
        Math.ceil(currentShovelRef.current.sandParticles.length * 0.3),
      );

      const remainingParticles = [...currentShovelRef.current.sandParticles];

      // Drop spilled sand back into the grid
      if (gridRef.current) {
        for (let i = 0; i < spillCount && remainingParticles.length > 0; i++) {
          const spilledParticle = remainingParticles.pop()!;

          // Calculate world position of spilled sand
          const worldX = Math.floor(
            (currentShovelRef.current.x + spilledParticle.relativeX) /
              CELL_SIZE,
          );
          const worldY = Math.floor(
            (currentShovelRef.current.y + spilledParticle.relativeY) /
              CELL_SIZE,
          );

          // Try to place spilled sand in grid
          let placed = false;

          // First check if spilled sand should go in bucket
          if (isInsideBucket(worldX, worldY)) {
            // Try to place in bucket first
            const bucketCenterX = Math.floor(
              (windowDimensions.width - 100) / CELL_SIZE,
            );
            const bucketTopY = Math.floor(
              (windowDimensions.height - 110) / CELL_SIZE,
            );
            const bucketBottomY = Math.floor(
              (windowDimensions.height - 10) / CELL_SIZE,
            );

            // Find lowest available position in bucket
            for (
              let checkY = bucketBottomY - 1;
              checkY >= bucketTopY && !placed;
              checkY--
            ) {
              for (
                let checkX = bucketCenterX - 3;
                checkX <= bucketCenterX + 3 && !placed;
                checkX++
              ) {
                if (
                  checkX >= 0 &&
                  checkX < gridWidthRef.current &&
                  checkY >= 0 &&
                  checkY < gridHeightRef.current &&
                  getCell(gridRef.current, checkX, checkY) === EMPTY
                ) {
                  setCell(gridRef.current, checkX, checkY, SAND);
                  placed = true;
                }
              }
            }
          }

          // If not placed in bucket, try normal placement
          for (let attempts = 0; attempts < 5 && !placed; attempts++) {
            const dropX = Math.max(
              0,
              Math.min(
                gridWidthRef.current - 1,
                worldX + (Math.random() - 0.5) * 4,
              ),
            );
            const dropY = Math.max(
              0,
              Math.min(gridHeightRef.current - 1, worldY + Math.random() * 3),
            );

            if (
              getCell(gridRef.current, Math.floor(dropX), Math.floor(dropY)) ===
              EMPTY
            ) {
              setCell(
                gridRef.current,
                Math.floor(dropX),
                Math.floor(dropY),
                SAND,
              );
              placed = true;
            }
          }
        }
      }

      // Update scoop with remaining particles
      newShovel.sandParticles = remainingParticles;
      newShovel.collectedSand = remainingParticles.length;
    }

    currentShovelRef.current = newShovel;
    setShovel(newShovel);
  };

  const handleMouseUp = () => {
    if (currentShovelRef.current.isDragging) {
      const newShovel = {
        ...currentShovelRef.current,
        isDragging: false,
        lastX: currentShovelRef.current.x,
        lastY: currentShovelRef.current.y,
      };
      currentShovelRef.current = newShovel;
      setShovel(newShovel);
    }
  };

  // Start dropping phase after fade-in
  useEffect(() => {
    if (gamePhase === "fade-in") {
      const timer = setTimeout(() => {
        onGameFadedIn(); // Notify parent that fade-in is complete
        setGamePhase("dropping");
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [gamePhase, onGameFadedIn]);

  // Transition from dropping to playing phase
  useEffect(() => {
    if (gamePhase === "dropping") {
      const timer = setTimeout(() => {
        setGamePhase("playing");
      }, 8000); // Let sand fill for 8 seconds
      return () => clearTimeout(timer);
    }
  }, [gamePhase]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: gamePhase === "fade-out" ? 0 : 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: gamePhase === "fade-out" ? 3 : 1 }}
      className={styles.gameContainer}
      style={{ background: "linear-gradient(to bottom, #87CEEB, #F4A460)" }} // Sky blue to sandy gold
    >
      {/* Fill me text above bucket */}
      {bucket.isActive && !bucketFull && windowDimensions && (
        <div className={styles.fillMeTextContainer}>
          <div
            className={styles.fillMeText}
            style={{
              left: windowDimensions.width * 0.9 - 20, // Center above bucket at 10% from right
              top: windowDimensions.height - 150, // 40px above the fixed bucket position
            }}
          >
            Fill me!
          </div>
        </div>
      )}

      {/* Canvas for cellular automata sand rendering */}
      <canvas
        ref={canvasRef}
        width={windowDimensions.width}
        height={windowDimensions.height}
        className={styles.canvas}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        style={{
          cursor: currentShovelRef.current.isDragging ? "none" : "grab",
        }}
      />
    </motion.div>
  );
}
