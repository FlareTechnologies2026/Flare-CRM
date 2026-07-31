import React, { useRef, useEffect, useCallback } from 'react';

/**
 * ElementBackground - Cinematic canvas-based background animations
 * Enhanced with Perlin noise, depth parallax, and advanced lighting
 * for 5 Elements Pipeline: Earth, Water, Fire, Air, Space
 */

// ============================================
// PERLIN NOISE IMPLEMENTATION
// ============================================
class PerlinNoise {
  constructor(seed = Math.random()) {
    this.permutation = this.generatePermutation(seed);
  }

  generatePermutation(seed) {
    const perm = [];
    for (let i = 0; i < 256; i++) perm[i] = i;

    // Seeded shuffle
    let n = seed * 10000;
    for (let i = 255; i > 0; i--) {
      n = (n * 16807) % 2147483647;
      const j = Math.floor((n / 2147483647) * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }

    // Duplicate for overflow
    return [...perm, ...perm];
  }

  fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  lerp(a, b, t) {
    return a + t * (b - a);
  }

  grad(hash, x, y) {
    const h = hash & 3;
    const u = h < 2 ? x : y;
    const v = h < 2 ? y : x;
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  }

  noise2D(x, y) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;

    x -= Math.floor(x);
    y -= Math.floor(y);

    const u = this.fade(x);
    const v = this.fade(y);

    const p = this.permutation;
    const A = p[X] + Y;
    const B = p[X + 1] + Y;

    return this.lerp(
      this.lerp(this.grad(p[A], x, y), this.grad(p[B], x - 1, y), u),
      this.lerp(this.grad(p[A + 1], x, y - 1), this.grad(p[B + 1], x - 1, y - 1), u),
      v
    );
  }

  // Fractal Brownian Motion for more detail
  fbm(x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
    let value = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxValue = 0;

    for (let i = 0; i < octaves; i++) {
      value += amplitude * this.noise2D(x * frequency, y * frequency);
      maxValue += amplitude;
      amplitude *= gain;
      frequency *= lacunarity;
    }

    return value / maxValue;
  }
}

const ElementBackground = ({ stage = 'earth', className = '' }) => {
  const canvasRef = useRef(null);
  const animationRef = useRef(null);
  const particlesRef = useRef([]);
  const noiseRef = useRef(new PerlinNoise(42));
  const timeRef = useRef(0);
  const mouseRef = useRef({ x: 0.5, y: 0.5 });

  // Map stage names to element keys
  const stageToElement = {
    new: 'earth',
    qualified: 'water',
    proposal: 'fire',
    negotiation: 'air',
    won: 'space',
    lost: 'earth'
  };

  const element = stageToElement[stage] || stage;

  // ============================================
  // LIGHTING SYSTEM
  // ============================================
  const applyLighting = useCallback((ctx, canvas, lightSources, ambientLevel = 0.3) => {
    // Create light accumulation
    const lightCanvas = document.createElement('canvas');
    lightCanvas.width = canvas.width;
    lightCanvas.height = canvas.height;
    const lightCtx = lightCanvas.getContext('2d');

    // Start with ambient
    lightCtx.fillStyle = `rgba(0, 0, 0, ${1 - ambientLevel})`;
    lightCtx.fillRect(0, 0, canvas.width, canvas.height);

    // Add each light source
    lightCtx.globalCompositeOperation = 'destination-out';
    lightSources.forEach(light => {
      const gradient = lightCtx.createRadialGradient(
        light.x, light.y, 0,
        light.x, light.y, light.radius
      );
      gradient.addColorStop(0, `rgba(0, 0, 0, ${light.intensity})`);
      gradient.addColorStop(0.5, `rgba(0, 0, 0, ${light.intensity * 0.5})`);
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      lightCtx.fillStyle = gradient;
      lightCtx.beginPath();
      lightCtx.arc(light.x, light.y, light.radius, 0, Math.PI * 2);
      lightCtx.fill();
    });

    // Apply lighting layer
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(lightCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }, []);

  // ============================================
  // DEPTH PARALLAX SYSTEM
  // ============================================
  const getParallaxOffset = useCallback((depth, time) => {
    const mouse = mouseRef.current;
    const parallaxStrength = depth * 20;
    const noiseX = noiseRef.current.noise2D(time * 0.0001, depth) * 10;
    const noiseY = noiseRef.current.noise2D(depth, time * 0.0001) * 10;

    return {
      x: (mouse.x - 0.5) * parallaxStrength + noiseX,
      y: (mouse.y - 0.5) * parallaxStrength * 0.5 + noiseY
    };
  }, []);

  // ============================================
  // EARTH ANIMATION - Enhanced with terrain noise
  // ============================================
  const initEarth = useCallback((canvas) => {
    const particles = [];
    const noise = noiseRef.current;

    // Dust particles at multiple depths
    for (let depth = 0; depth < 3; depth++) {
      const count = 30 - depth * 8;
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          z: depth * 0.3 + Math.random() * 0.3,
          size: (3 - depth) * 1.5 + Math.random() * 2,
          baseSpeed: 0.2 + Math.random() * 0.3,
          noiseOffset: Math.random() * 1000,
          opacity: (0.6 - depth * 0.15) * (0.5 + Math.random() * 0.5),
          type: 'dust'
        });
      }
    }

    // Floating rock debris with depth
    for (let i = 0; i < 12; i++) {
      const depth = Math.random();
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        z: depth,
        size: 5 + (1 - depth) * 10 + Math.random() * 5,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.005,
        noiseOffset: Math.random() * 1000,
        opacity: 0.3 + (1 - depth) * 0.3,
        vertices: Math.floor(Math.random() * 3) + 5,
        type: 'rock'
      });
    }

    // Ground crack system
    for (let i = 0; i < 6; i++) {
      const startX = Math.random() * canvas.width;
      const startY = canvas.height * (0.5 + Math.random() * 0.3);
      const segments = [];
      let x = startX, y = startY;

      for (let j = 0; j < 8; j++) {
        const angle = noise.noise2D(i * 10, j * 0.5) * Math.PI * 0.5 - Math.PI * 0.25;
        const length = 30 + Math.random() * 50;
        x += Math.cos(angle) * length;
        y += Math.sin(angle) * length * 0.3;
        segments.push({ x, y });
      }

      particles.push({
        startX, startY, segments,
        opacity: 0.1 + Math.random() * 0.1,
        width: 1 + Math.random(),
        type: 'crack'
      });
    }

    return particles;
  }, []);

  const drawEarth = useCallback((ctx, canvas, particles, time) => {
    const noise = noiseRef.current;
    const width = canvas.width;
    const height = canvas.height;

    // Dynamic gradient background with noise
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    const noiseVal = noise.fbm(time * 0.00005, 0, 2) * 0.1;
    bgGrad.addColorStop(0, `rgb(${28 + noiseVal * 20}, ${18 + noiseVal * 10}, ${8})`);
    bgGrad.addColorStop(0.5, '#0d0a04');
    bgGrad.addColorStop(1, `rgb(${28 + noiseVal * 15}, ${18 + noiseVal * 8}, ${8})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Terrain layers with Perlin noise displacement
    for (let layer = 0; layer < 4; layer++) {
      const depth = layer / 4;
      const parallax = getParallaxOffset(depth, time);
      const baseY = height * (0.55 + layer * 0.12);

      ctx.beginPath();
      ctx.moveTo(-10, height);

      for (let x = -10; x <= width + 10; x += 8) {
        const noiseVal = noise.fbm(
          (x + parallax.x) * 0.003 + time * 0.00002,
          layer * 10,
          3
        );
        const y = baseY + noiseVal * 40 + parallax.y;
        ctx.lineTo(x, y);
      }

      ctx.lineTo(width + 10, height);
      ctx.closePath();

      const layerGrad = ctx.createLinearGradient(0, baseY - 40, 0, height);
      const alpha = 0.15 - layer * 0.03;
      layerGrad.addColorStop(0, `rgba(139, 69, 19, ${alpha})`);
      layerGrad.addColorStop(0.3, `rgba(101, 67, 33, ${alpha * 0.8})`);
      layerGrad.addColorStop(1, `rgba(60, 40, 20, ${alpha * 0.3})`);
      ctx.fillStyle = layerGrad;
      ctx.fill();
    }

    // Draw cracks with subtle animation
    particles.filter(p => p.type === 'crack').forEach(crack => {
      ctx.beginPath();
      ctx.moveTo(crack.startX, crack.startY);

      crack.segments.forEach((seg, i) => {
        const wobble = noise.noise2D(time * 0.0003 + i, crack.startX * 0.01) * 3;
        ctx.lineTo(seg.x + wobble, seg.y);
      });

      ctx.strokeStyle = `rgba(139, 69, 19, ${crack.opacity})`;
      ctx.lineWidth = crack.width;
      ctx.stroke();

      // Crack glow
      ctx.strokeStyle = `rgba(210, 105, 30, ${crack.opacity * 0.3})`;
      ctx.lineWidth = crack.width + 2;
      ctx.filter = 'blur(2px)';
      ctx.stroke();
      ctx.filter = 'none';
    });

    // Draw rocks with depth sorting
    const rocks = particles.filter(p => p.type === 'rock').sort((a, b) => b.z - a.z);
    rocks.forEach(p => {
      const parallax = getParallaxOffset(p.z, time);
      const noiseX = noise.noise2D(time * 0.0002 + p.noiseOffset, p.y * 0.01) * 15 * (1 - p.z);
      const noiseY = noise.noise2D(p.x * 0.01, time * 0.0002 + p.noiseOffset) * 10 * (1 - p.z);

      const x = p.x + parallax.x + noiseX;
      const y = p.y + parallax.y + noiseY;

      p.rotation += p.rotationSpeed * (1 - p.z * 0.5);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.rotation);

      // Draw irregular rock shape
      ctx.beginPath();
      for (let i = 0; i <= p.vertices; i++) {
        const angle = (i / p.vertices) * Math.PI * 2;
        const radius = p.size * (0.7 + noise.noise2D(angle * 2, p.noiseOffset) * 0.3);
        const px = Math.cos(angle) * radius;
        const py = Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      // Rock gradient with depth-based color
      const rockGrad = ctx.createLinearGradient(-p.size, -p.size, p.size, p.size);
      const brightness = 1 - p.z * 0.3;
      rockGrad.addColorStop(0, `rgba(${139 * brightness}, ${69 * brightness}, ${19 * brightness}, ${p.opacity})`);
      rockGrad.addColorStop(1, `rgba(${80 * brightness}, ${40 * brightness}, ${10 * brightness}, ${p.opacity})`);
      ctx.fillStyle = rockGrad;
      ctx.fill();

      // Highlight edge
      ctx.strokeStyle = `rgba(210, 105, 30, ${p.opacity * 0.4 * brightness})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();
    });

    // Draw dust with depth and lighting
    const dustParticles = particles.filter(p => p.type === 'dust').sort((a, b) => b.z - a.z);
    dustParticles.forEach(p => {
      const parallax = getParallaxOffset(p.z, time);
      const noiseVal = noise.fbm(
        time * 0.0003 + p.noiseOffset,
        p.y * 0.01 + time * 0.0001,
        2
      );

      p.x += (noiseVal * 0.5 + 0.1) * (1 - p.z);
      p.y -= p.baseSpeed * (1 - p.z * 0.5);

      if (p.y < -20) {
        p.y = height + 20;
        p.x = Math.random() * width;
      }
      if (p.x > width + 20) p.x = -20;

      const x = p.x + parallax.x;
      const y = p.y + parallax.y;

      // Dust glow
      const glowGrad = ctx.createRadialGradient(x, y, 0, x, y, p.size * 3);
      glowGrad.addColorStop(0, `rgba(196, 165, 116, ${p.opacity * 0.5})`);
      glowGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(x - p.size * 3, y - p.size * 3, p.size * 6, p.size * 6);

      // Dust particle
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(196, 165, 116, ${p.opacity})`;
      ctx.fill();
    });

    // Apply lighting
    const lights = [
      { x: width * 0.3, y: height * 0.2, radius: width * 0.5, intensity: 0.4 },
      { x: width * 0.7, y: height * 0.8, radius: width * 0.4, intensity: 0.3 },
      { x: width * 0.5 + noise.noise2D(time * 0.0002, 0) * 50, y: height * 0.5, radius: width * 0.3, intensity: 0.2 }
    ];
    applyLighting(ctx, canvas, lights, 0.5);

    // Vignette
    const vignetteGrad = ctx.createRadialGradient(
      width / 2, height / 2, height * 0.2,
      width / 2, height / 2, width * 0.8
    );
    vignetteGrad.addColorStop(0, 'transparent');
    vignetteGrad.addColorStop(1, 'rgba(0, 0, 0, 0.4)');
    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, width, height);
  }, [getParallaxOffset, applyLighting]);

  // ============================================
  // WATER ANIMATION - Enhanced with fluid dynamics
  // ============================================
  const initWater = useCallback((canvas) => {
    const particles = [];

    // Underwater plants/seaweed at the bottom
    const plantCount = 8;
    for (let i = 0; i < plantCount; i++) {
      const baseX = (canvas.width / (plantCount + 1)) * (i + 1) + (Math.random() - 0.5) * 50;
      const segments = 5 + Math.floor(Math.random() * 4);
      const plantHeight = 40 + Math.random() * 60;

      particles.push({
        x: baseX,
        y: canvas.height,
        segments,
        segmentHeight: plantHeight / segments,
        width: 3 + Math.random() * 4,
        swaySpeed: 0.001 + Math.random() * 0.002,
        swayPhase: Math.random() * Math.PI * 2,
        hue: 120 + Math.random() * 40, // Green to teal
        opacity: 0.6 + Math.random() * 0.3,
        type: 'plant'
      });
    }

    // Fish swimming
    const fishColors = [
      { body: '#ff6b6b', fin: '#ee5a5a', eye: '#fff' },  // Red fish
      { body: '#ffd93d', fin: '#ffcd00', eye: '#333' },  // Yellow fish
      { body: '#6bcb77', fin: '#4ade80', eye: '#fff' },  // Green fish
      { body: '#4d96ff', fin: '#3b82f6', eye: '#fff' },  // Blue fish
      { body: '#ff8fab', fin: '#f472b6', eye: '#333' },  // Pink fish
      { body: '#a78bfa', fin: '#8b5cf6', eye: '#fff' },  // Purple fish
    ];

    for (let i = 0; i < 8; i++) {
      const color = fishColors[Math.floor(Math.random() * fishColors.length)];
      const direction = Math.random() > 0.5 ? 1 : -1;
      particles.push({
        x: Math.random() * canvas.width,
        y: canvas.height * (0.3 + Math.random() * 0.5),
        size: 12 + Math.random() * 15,
        speed: (0.5 + Math.random() * 1) * direction,
        direction,
        wobblePhase: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.05 + Math.random() * 0.03,
        tailPhase: Math.random() * Math.PI * 2,
        ...color,
        z: 0.3 + Math.random() * 0.4,
        type: 'fish'
      });
    }

    // Small fish school
    const schoolCenterX = canvas.width * (0.3 + Math.random() * 0.4);
    const schoolCenterY = canvas.height * (0.3 + Math.random() * 0.3);
    for (let i = 0; i < 12; i++) {
      particles.push({
        x: schoolCenterX + (Math.random() - 0.5) * 100,
        y: schoolCenterY + (Math.random() - 0.5) * 60,
        size: 5 + Math.random() * 4,
        speed: 0.8 + Math.random() * 0.4,
        direction: 1,
        wobblePhase: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.08 + Math.random() * 0.04,
        tailPhase: Math.random() * Math.PI * 2,
        body: '#87CEEB',
        fin: '#5fb3d4',
        eye: '#fff',
        z: 0.5,
        schoolOffsetX: (Math.random() - 0.5) * 80,
        schoolOffsetY: (Math.random() - 0.5) * 40,
        type: 'schoolFish'
      });
    }

    // Bubbles at multiple depths
    for (let depth = 0; depth < 3; depth++) {
      const count = 20 - depth * 5;
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          z: depth * 0.3 + Math.random() * 0.3,
          size: (3 - depth) * 2 + Math.random() * 3,
          speed: 0.3 + Math.random() * 0.5,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleSpeed: 0.02 + Math.random() * 0.02,
          opacity: (0.5 - depth * 0.1) * (0.5 + Math.random() * 0.5),
          type: 'bubble'
        });
      }
    }

    // Light caustics
    for (let i = 0; i < 15; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height * 0.6,
        size: 50 + Math.random() * 80,
        phase: Math.random() * Math.PI * 2,
        speed: 0.001 + Math.random() * 0.002,
        opacity: 0.05 + Math.random() * 0.08,
        noiseOffset: Math.random() * 1000,
        type: 'caustic'
      });
    }

    // Deep particles (plankton/debris)
    for (let i = 0; i < 40; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        z: 0.5 + Math.random() * 0.5,
        size: 1 + Math.random() * 2,
        noiseOffset: Math.random() * 1000,
        opacity: 0.2 + Math.random() * 0.3,
        type: 'plankton'
      });
    }

    return particles;
  }, []);

  const drawWater = useCallback((ctx, canvas, particles, time) => {
    const noise = noiseRef.current;
    const width = canvas.width;
    const height = canvas.height;

    // Bright underwater gradient with noise variation
    const depthNoise = noise.fbm(time * 0.00003, 0, 2) * 0.1;
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, `rgb(${20 + depthNoise * 20}, ${80 + depthNoise * 30}, ${130 + depthNoise * 30})`);
    bgGrad.addColorStop(0.3, `rgb(${15 + depthNoise * 15}, ${60 + depthNoise * 25}, ${110 + depthNoise * 25})`);
    bgGrad.addColorStop(0.6, `rgb(${10 + depthNoise * 10}, ${45 + depthNoise * 20}, ${90 + depthNoise * 20})`);
    bgGrad.addColorStop(1, `rgb(${8 + depthNoise * 8}, ${35 + depthNoise * 15}, ${70 + depthNoise * 15})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Draw caustic light patterns - brighter
    particles.filter(p => p.type === 'caustic').forEach(p => {
      const noiseVal = noise.fbm(
        p.x * 0.005 + time * 0.0001,
        p.y * 0.005 + p.noiseOffset,
        3
      );

      const x = p.x + Math.sin(time * p.speed + p.phase) * 30;
      const y = p.y + noiseVal * 20;
      const size = p.size * (0.8 + noiseVal * 0.4);
      const opacity = (p.opacity * 2) * (0.6 + Math.sin(time * p.speed * 2 + p.phase) * 0.4);

      // Multi-layered caustic - enhanced brightness
      for (let layer = 0; layer < 3; layer++) {
        const layerOffset = layer * 10;
        const causticGrad = ctx.createRadialGradient(
          x + layerOffset, y + layerOffset, 0,
          x + layerOffset, y + layerOffset, size
        );
        causticGrad.addColorStop(0, `rgba(200, 240, 255, ${opacity * (1 - layer * 0.25)})`);
        causticGrad.addColorStop(0.5, `rgba(100, 220, 230, ${opacity * 0.5 * (1 - layer * 0.25)})`);
        causticGrad.addColorStop(1, 'transparent');

        ctx.fillStyle = causticGrad;
        ctx.beginPath();

        // Organic caustic shape using noise
        ctx.save();
        ctx.translate(x + layerOffset, y + layerOffset);
        ctx.beginPath();
        for (let i = 0; i <= 32; i++) {
          const angle = (i / 32) * Math.PI * 2;
          const radiusNoise = noise.noise2D(
            Math.cos(angle) * 2 + time * 0.001,
            Math.sin(angle) * 2 + p.noiseOffset
          );
          const radius = size * (0.6 + radiusNoise * 0.4);
          const px = Math.cos(angle) * radius;
          const py = Math.sin(angle) * radius * 0.6;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });

    // Draw wave layers with fluid noise
    for (let layer = 0; layer < 6; layer++) {
      const depth = layer / 6;
      const parallax = getParallaxOffset(depth, time);
      const baseY = height * (0.3 + layer * 0.1);
      const amplitude = 25 - layer * 3;
      const speed = 0.0003 - layer * 0.00003;

      ctx.beginPath();
      ctx.moveTo(-10, height);

      for (let x = -10; x <= width + 10; x += 6) {
        const noiseVal = noise.fbm(
          (x + parallax.x) * 0.004 + time * speed,
          layer * 5 + time * speed * 0.5,
          4
        );
        const y = baseY + noiseVal * amplitude + parallax.y +
          Math.sin((x + time * 0.05) * 0.02) * 10;
        ctx.lineTo(x, y);
      }

      ctx.lineTo(width + 10, height);
      ctx.closePath();

      const waveGrad = ctx.createLinearGradient(0, baseY - amplitude, 0, height);
      const alpha = 0.15 - layer * 0.015;
      waveGrad.addColorStop(0, `rgba(80, 180, 230, ${alpha})`);
      waveGrad.addColorStop(0.3, `rgba(60, 220, 230, ${alpha * 0.8})`);
      waveGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = waveGrad;
      ctx.fill();
    }

    // Draw underwater plants/seaweed
    particles.filter(p => p.type === 'plant').forEach(p => {
      const sway = Math.sin(time * p.swaySpeed + p.swayPhase) * 15;

      ctx.save();
      ctx.lineCap = 'round';

      // Draw plant stem with segments
      let currentX = p.x;
      let currentY = p.y;

      for (let i = 0; i < p.segments; i++) {
        const segmentSway = sway * (i / p.segments) * 1.5;
        const nextX = p.x + segmentSway + Math.sin(time * p.swaySpeed * 1.5 + i) * 5;
        const nextY = currentY - p.segmentHeight;

        const gradient = ctx.createLinearGradient(currentX, currentY, nextX, nextY);
        gradient.addColorStop(0, `hsla(${p.hue}, 70%, ${35 + i * 6}%, ${p.opacity + 0.2})`);
        gradient.addColorStop(1, `hsla(${p.hue + 10}, 80%, ${40 + i * 6}%, ${p.opacity + 0.2})`);

        ctx.beginPath();
        ctx.moveTo(currentX, currentY);
        ctx.quadraticCurveTo(
          currentX + segmentSway * 0.5,
          (currentY + nextY) / 2,
          nextX,
          nextY
        );
        ctx.strokeStyle = gradient;
        ctx.lineWidth = p.width * (1 - i * 0.1);
        ctx.stroke();

        // Add small leaves - brighter
        if (i > 1 && i % 2 === 0) {
          const leafSize = 6 + Math.random() * 4;
          ctx.beginPath();
          ctx.ellipse(nextX + 5, nextY, leafSize, leafSize * 0.4, Math.PI * 0.3, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${p.hue + 20}, 75%, 50%, ${p.opacity})`;
          ctx.fill();

          ctx.beginPath();
          ctx.ellipse(nextX - 5, nextY - 5, leafSize * 0.8, leafSize * 0.3, -Math.PI * 0.3, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${p.hue + 10}, 70%, 45%, ${p.opacity})`;
          ctx.fill();
        }

        currentX = nextX;
        currentY = nextY;
      }

      ctx.restore();
    });

    // Draw fish
    const drawFish = (p, x, y) => {
      const tailWag = Math.sin(time * 0.01 + p.tailPhase) * 0.3;

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(p.direction, 1);

      // Fish body
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.body;
      ctx.fill();

      // Tail
      ctx.beginPath();
      ctx.moveTo(-p.size * 0.7, 0);
      ctx.lineTo(-p.size * 1.4, -p.size * 0.4 + tailWag * p.size);
      ctx.lineTo(-p.size * 1.4, p.size * 0.4 + tailWag * p.size);
      ctx.closePath();
      ctx.fillStyle = p.fin;
      ctx.fill();

      // Dorsal fin
      ctx.beginPath();
      ctx.moveTo(0, -p.size * 0.4);
      ctx.lineTo(p.size * 0.3, -p.size * 0.7);
      ctx.lineTo(p.size * 0.5, -p.size * 0.4);
      ctx.closePath();
      ctx.fillStyle = p.fin;
      ctx.fill();

      // Eye
      ctx.beginPath();
      ctx.arc(p.size * 0.4, -p.size * 0.1, p.size * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = p.eye;
      ctx.fill();

      // Pupil
      ctx.beginPath();
      ctx.arc(p.size * 0.45, -p.size * 0.1, p.size * 0.07, 0, Math.PI * 2);
      ctx.fillStyle = '#000';
      ctx.fill();

      ctx.restore();
    };

    // Draw individual fish
    particles.filter(p => p.type === 'fish').forEach(p => {
      p.wobblePhase += p.wobbleSpeed;
      p.tailPhase += 0.15;
      p.x += p.speed;

      // Wrap around
      if (p.direction > 0 && p.x > width + p.size * 2) {
        p.x = -p.size * 2;
        p.y = height * (0.3 + Math.random() * 0.5);
      } else if (p.direction < 0 && p.x < -p.size * 2) {
        p.x = width + p.size * 2;
        p.y = height * (0.3 + Math.random() * 0.5);
      }

      const wobbleY = Math.sin(p.wobblePhase) * 8;
      const parallax = getParallaxOffset(p.z, time);

      drawFish(p, p.x + parallax.x, p.y + wobbleY + parallax.y);
    });

    // Draw school of fish
    const schoolBaseX = (time * 0.5) % (width + 200) - 100;
    const schoolBaseY = height * 0.35 + Math.sin(time * 0.001) * 30;

    particles.filter(p => p.type === 'schoolFish').forEach(p => {
      p.tailPhase += 0.2;

      const x = schoolBaseX + p.schoolOffsetX + Math.sin(time * 0.002 + p.wobblePhase) * 10;
      const y = schoolBaseY + p.schoolOffsetY + Math.cos(time * 0.002 + p.wobblePhase) * 5;

      drawFish(p, x, y);
    });

    // Draw plankton/debris
    particles.filter(p => p.type === 'plankton').forEach(p => {
      const noiseX = noise.noise2D(time * 0.0002 + p.noiseOffset, p.y * 0.01);
      const noiseY = noise.noise2D(p.x * 0.01, time * 0.0002 + p.noiseOffset);

      p.x += noiseX * 0.5;
      p.y += noiseY * 0.3 - 0.1;

      if (p.y < -10) { p.y = height + 10; p.x = Math.random() * width; }
      if (p.x < -10) p.x = width + 10;
      if (p.x > width + 10) p.x = -10;

      const parallax = getParallaxOffset(p.z, time);
      const x = p.x + parallax.x;
      const y = p.y + parallax.y;

      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(200, 230, 255, ${p.opacity * (1 - p.z * 0.5)})`;
      ctx.fill();
    });

    // Draw bubbles with depth
    const bubbles = particles.filter(p => p.type === 'bubble').sort((a, b) => b.z - a.z);
    bubbles.forEach(p => {
      p.wobblePhase += p.wobbleSpeed;
      p.y -= p.speed * (1 - p.z * 0.3);
      p.x += Math.sin(p.wobblePhase) * 0.8;

      if (p.y < -p.size * 2) {
        p.y = height + p.size * 2;
        p.x = Math.random() * width;
      }

      const parallax = getParallaxOffset(p.z, time);
      const x = p.x + parallax.x;
      const y = p.y + parallax.y;

      // Bubble body - brighter
      const bubbleGrad = ctx.createRadialGradient(
        x - p.size * 0.3, y - p.size * 0.3, 0,
        x, y, p.size
      );
      bubbleGrad.addColorStop(0, `rgba(255, 255, 255, ${p.opacity * 0.6})`);
      bubbleGrad.addColorStop(0.5, `rgba(220, 245, 255, ${p.opacity * 0.35})`);
      bubbleGrad.addColorStop(1, `rgba(150, 210, 240, ${p.opacity * 0.15})`);

      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = bubbleGrad;
      ctx.fill();

      // Bubble highlight - brighter
      ctx.beginPath();
      ctx.arc(x - p.size * 0.3, y - p.size * 0.3, p.size * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${p.opacity * 0.9})`;
      ctx.fill();

      // Bubble rim - brighter
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(220, 250, 255, ${p.opacity * 0.5})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });

    // Surface light shimmer - brighter
    const shimmerY = 30;
    for (let x = 0; x < width; x += 15) {
      const shimmerNoise = noise.fbm(x * 0.01 + time * 0.001, time * 0.0005, 2);
      const intensity = 0.25 + shimmerNoise * 0.25;

      ctx.fillStyle = `rgba(200, 240, 255, ${intensity})`;
      ctx.fillRect(x, shimmerY + shimmerNoise * 10, 12, 4);
    }

    // Add god rays / light beams from surface
    ctx.save();
    for (let i = 0; i < 5; i++) {
      const rayX = width * (0.1 + i * 0.2);
      const rayNoise = noise.noise2D(rayX * 0.01, time * 0.0003);
      const rayWidth = 40 + rayNoise * 20;
      const rayOpacity = 0.06 + rayNoise * 0.04;

      const rayGrad = ctx.createLinearGradient(rayX, 0, rayX, height);
      rayGrad.addColorStop(0, `rgba(180, 230, 255, ${rayOpacity})`);
      rayGrad.addColorStop(0.5, `rgba(100, 200, 230, ${rayOpacity * 0.4})`);
      rayGrad.addColorStop(1, 'transparent');

      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(rayX - rayWidth / 2, 0);
      ctx.lineTo(rayX + rayWidth / 2, 0);
      ctx.lineTo(rayX + rayWidth * 0.8 + rayNoise * 30, height);
      ctx.lineTo(rayX - rayWidth * 0.8 + rayNoise * 30, height);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Apply lighting - brighter ambient
    const lights = [
      { x: width * 0.5, y: -50, radius: width * 0.9, intensity: 0.7 },
      { x: width * 0.3, y: height * 0.3, radius: width * 0.4, intensity: 0.4 }
    ];
    applyLighting(ctx, canvas, lights, 0.6);

    // Softer water vignette
    const vignetteGrad = ctx.createRadialGradient(
      width / 2, height * 0.3, height * 0.2,
      width / 2, height / 2, width * 0.95
    );
    vignetteGrad.addColorStop(0, 'transparent');
    vignetteGrad.addColorStop(0.8, 'rgba(0, 20, 50, 0.15)');
    vignetteGrad.addColorStop(1, 'rgba(0, 15, 40, 0.25)');
    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, width, height);
  }, [getParallaxOffset, applyLighting]);

  // ============================================
  // FIRE ANIMATION - Enhanced with turbulent flames
  // ============================================
  const initFire = useCallback((canvas) => {
    const particles = [];

    // Ember particles at multiple depths
    for (let depth = 0; depth < 3; depth++) {
      const count = 40 - depth * 10;
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * canvas.width,
          y: canvas.height + Math.random() * 50,
          z: depth * 0.3 + Math.random() * 0.3,
          size: (3 - depth) * 2 + Math.random() * 2,
          speedY: -1.5 - Math.random() * 2,
          speedX: (Math.random() - 0.5) * 0.5,
          life: 1,
          maxLife: 0.8 + Math.random() * 0.4,
          noiseOffset: Math.random() * 1000,
          hue: Math.random() * 40, // 0=red, 40=yellow
          type: 'ember'
        });
      }
    }

    // Flame sources
    const flameCount = Math.floor(canvas.width / 80);
    for (let i = 0; i < flameCount; i++) {
      particles.push({
        x: canvas.width * ((i + 0.5) / flameCount),
        baseY: canvas.height,
        height: 100 + Math.random() * 80,
        width: 40 + Math.random() * 30,
        phase: Math.random() * Math.PI * 2,
        noiseOffset: Math.random() * 1000,
        type: 'flame'
      });
    }

    // Heat distortion layers
    for (let i = 0; i < 5; i++) {
      particles.push({
        y: canvas.height * (0.3 + i * 0.12),
        amplitude: 3 + Math.random() * 2,
        frequency: 0.02 + Math.random() * 0.01,
        speed: 0.003 + Math.random() * 0.002,
        phase: Math.random() * Math.PI * 2,
        type: 'heat'
      });
    }

    return particles;
  }, []);

  const drawFire = useCallback((ctx, canvas, particles, time) => {
    const noise = noiseRef.current;
    const width = canvas.width;
    const height = canvas.height;

    // Dynamic fiery background
    const heatNoise = noise.fbm(time * 0.0001, 0, 2) * 0.1;
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, `rgb(${26 + heatNoise * 20}, ${10}, ${4})`);
    bgGrad.addColorStop(0.4, '#0d0502');
    bgGrad.addColorStop(0.7, `rgb(${30 + heatNoise * 25}, ${12}, ${5})`);
    bgGrad.addColorStop(1, `rgb(${50 + heatNoise * 30}, ${20}, ${8})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Heat distortion effect
    particles.filter(p => p.type === 'heat').forEach(p => {
      ctx.save();
      ctx.globalAlpha = 0.03;

      for (let x = 0; x < width; x += 15) {
        const distortNoise = noise.noise2D(x * p.frequency + time * p.speed, p.y * 0.01);
        const offset = distortNoise * p.amplitude;

        const heatGrad = ctx.createLinearGradient(x, p.y - 20, x, p.y + 40);
        heatGrad.addColorStop(0, 'transparent');
        heatGrad.addColorStop(0.5, 'rgba(255, 100, 0, 0.3)');
        heatGrad.addColorStop(1, 'transparent');

        ctx.fillStyle = heatGrad;
        ctx.fillRect(x + offset, p.y - 20, 12, 60);
      }
      ctx.restore();
    });

    // Draw flame tongues with turbulent noise
    particles.filter(p => p.type === 'flame').forEach(p => {
      const flameNoise = noise.fbm(time * 0.003 + p.noiseOffset, p.x * 0.01, 3);
      const heightMod = 0.7 + flameNoise * 0.6;
      const currentHeight = p.height * heightMod;
      const sway = noise.noise2D(time * 0.002, p.noiseOffset) * 30;

      // Multiple flame layers for depth
      for (let layer = 2; layer >= 0; layer--) {
        const layerWidth = p.width * (1 - layer * 0.2);
        const layerHeight = currentHeight * (1 - layer * 0.15);
        const layerSway = sway * (1 + layer * 0.3);

        ctx.beginPath();
        ctx.moveTo(p.x - layerWidth / 2, p.baseY);

        // Left edge
        const leftNoise = noise.fbm(time * 0.004 + layer, p.noiseOffset, 2);
        const leftCP1 = { x: p.x - layerWidth * 0.4 + leftNoise * 15 + layerSway * 0.3, y: p.baseY - layerHeight * 0.3 };
        const leftCP2 = { x: p.x - layerWidth * 0.2 + layerSway * 0.6, y: p.baseY - layerHeight * 0.6 };

        // Tip
        const tipNoise = noise.fbm(time * 0.005 + layer * 2, p.noiseOffset + 100, 2);
        const tipX = p.x + layerSway + tipNoise * 20;
        const tipY = p.baseY - layerHeight;

        // Right edge
        const rightNoise = noise.fbm(time * 0.004 + layer + 50, p.noiseOffset + 200, 2);
        const rightCP1 = { x: p.x + layerWidth * 0.2 + layerSway * 0.6, y: p.baseY - layerHeight * 0.6 };
        const rightCP2 = { x: p.x + layerWidth * 0.4 + rightNoise * 15 + layerSway * 0.3, y: p.baseY - layerHeight * 0.3 };

        ctx.bezierCurveTo(leftCP1.x, leftCP1.y, leftCP2.x, leftCP2.y, tipX, tipY);
        ctx.bezierCurveTo(rightCP1.x, rightCP1.y, rightCP2.x, rightCP2.y, p.x + layerWidth / 2, p.baseY);
        ctx.closePath();

        // Flame gradient
        const flameGrad = ctx.createLinearGradient(p.x, p.baseY, tipX, tipY);
        if (layer === 0) {
          flameGrad.addColorStop(0, 'rgba(255, 255, 200, 0.9)');
          flameGrad.addColorStop(0.3, 'rgba(255, 200, 50, 0.7)');
          flameGrad.addColorStop(0.6, 'rgba(255, 100, 0, 0.4)');
          flameGrad.addColorStop(1, 'transparent');
        } else if (layer === 1) {
          flameGrad.addColorStop(0, 'rgba(255, 150, 0, 0.6)');
          flameGrad.addColorStop(0.4, 'rgba(255, 80, 0, 0.4)');
          flameGrad.addColorStop(1, 'transparent');
        } else {
          flameGrad.addColorStop(0, 'rgba(255, 69, 0, 0.4)');
          flameGrad.addColorStop(0.5, 'rgba(200, 50, 0, 0.2)');
          flameGrad.addColorStop(1, 'transparent');
        }

        ctx.fillStyle = flameGrad;
        ctx.fill();
      }

      // Flame glow
      const glowGrad = ctx.createRadialGradient(
        p.x + sway * 0.5, p.baseY - currentHeight * 0.3, 0,
        p.x + sway * 0.5, p.baseY - currentHeight * 0.3, currentHeight * 0.8
      );
      glowGrad.addColorStop(0, 'rgba(255, 150, 0, 0.15)');
      glowGrad.addColorStop(0.5, 'rgba(255, 69, 0, 0.05)');
      glowGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(p.x - currentHeight, p.baseY - currentHeight * 1.5, currentHeight * 2, currentHeight * 1.5);
    });

    // Draw embers with depth
    const embers = particles.filter(p => p.type === 'ember').sort((a, b) => b.z - a.z);
    embers.forEach(p => {
      const noiseX = noise.noise2D(time * 0.002 + p.noiseOffset, p.y * 0.01);
      const noiseY = noise.noise2D(p.x * 0.01, time * 0.002 + p.noiseOffset);

      p.x += p.speedX + noiseX * 2 * (1 - p.z);
      p.y += p.speedY * (1 - p.z * 0.3) + noiseY * 0.5;
      p.life -= 0.004 / p.maxLife;

      if (p.life <= 0 || p.y < -30) {
        p.y = height + 30;
        p.x = Math.random() * width;
        p.life = 1;
        p.hue = Math.random() * 40;
      }

      const parallax = getParallaxOffset(p.z, time);
      const x = p.x + parallax.x;
      const y = p.y + parallax.y;
      const alpha = p.life * (1 - p.z * 0.3);

      // Ember glow
      const glowSize = p.size * 4 * (0.5 + p.life * 0.5);
      const glowGrad = ctx.createRadialGradient(x, y, 0, x, y, glowSize);
      glowGrad.addColorStop(0, `hsla(${p.hue}, 100%, 60%, ${alpha * 0.6})`);
      glowGrad.addColorStop(0.5, `hsla(${p.hue}, 100%, 50%, ${alpha * 0.2})`);
      glowGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(x - glowSize, y - glowSize, glowSize * 2, glowSize * 2);

      // Ember core
      ctx.beginPath();
      ctx.arc(x, y, p.size * (0.5 + p.life * 0.5), 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue + 20}, 100%, 70%, ${alpha})`;
      ctx.fill();
    });

    // Bottom heat glow
    const bottomGlow = ctx.createLinearGradient(0, height, 0, height - 250);
    bottomGlow.addColorStop(0, 'rgba(255, 100, 0, 0.4)');
    bottomGlow.addColorStop(0.3, 'rgba(255, 69, 0, 0.2)');
    bottomGlow.addColorStop(0.6, 'rgba(200, 50, 0, 0.1)');
    bottomGlow.addColorStop(1, 'transparent');
    ctx.fillStyle = bottomGlow;
    ctx.fillRect(0, height - 250, width, 250);

    // Apply lighting
    const lights = [
      { x: width * 0.5, y: height, radius: width * 0.6, intensity: 0.6 },
      { x: width * 0.3, y: height * 0.7, radius: width * 0.3, intensity: 0.3 },
      { x: width * 0.7, y: height * 0.7, radius: width * 0.3, intensity: 0.3 }
    ];
    applyLighting(ctx, canvas, lights, 0.35);

    // Vignette with warm tint
    const vignetteGrad = ctx.createRadialGradient(
      width / 2, height, 0,
      width / 2, height / 2, width * 0.9
    );
    vignetteGrad.addColorStop(0, 'transparent');
    vignetteGrad.addColorStop(0.7, 'rgba(20, 5, 0, 0.3)');
    vignetteGrad.addColorStop(1, 'rgba(10, 0, 0, 0.5)');
    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, width, height);
  }, [getParallaxOffset, applyLighting]);

  // ============================================
  // AIR ANIMATION - Enhanced with flow fields
  // ============================================
  const initAir = useCallback((canvas) => {
    const particles = [];

    // Wind particles at multiple depths
    for (let depth = 0; depth < 3; depth++) {
      const count = 30 - depth * 8;
      for (let i = 0; i < count; i++) {
        particles.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          z: depth * 0.3 + Math.random() * 0.3,
          size: (3 - depth) + Math.random() * 2,
          speed: 1 + Math.random() * 2,
          noiseOffset: Math.random() * 1000,
          opacity: (0.4 - depth * 0.1) * (0.5 + Math.random() * 0.5),
          trail: [],
          maxTrail: 8 + Math.floor(Math.random() * 8),
          type: 'windParticle'
        });
      }
    }

    // Wind streaks
    for (let i = 0; i < 15; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        length: 80 + Math.random() * 120,
        speed: 2 + Math.random() * 3,
        curve: 0.3 + Math.random() * 0.4,
        opacity: 0.05 + Math.random() * 0.1,
        noiseOffset: Math.random() * 1000,
        z: Math.random() * 0.5,
        type: 'streak'
      });
    }

    // Mist clouds
    for (let i = 0; i < 6; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        size: 120 + Math.random() * 100,
        speed: 0.2 + Math.random() * 0.3,
        opacity: 0.03 + Math.random() * 0.04,
        noiseOffset: Math.random() * 1000,
        z: 0.7 + Math.random() * 0.3,
        type: 'mist'
      });
    }

    return particles;
  }, []);

  const drawAir = useCallback((ctx, canvas, particles, time) => {
    const noise = noiseRef.current;
    const width = canvas.width;
    const height = canvas.height;

    // Ethereal sky gradient
    const skyNoise = noise.fbm(time * 0.00003, 0, 2) * 0.1;
    const bgGrad = ctx.createLinearGradient(0, 0, width * 0.3, height);
    bgGrad.addColorStop(0, `rgb(${4 + skyNoise * 10}, ${26 + skyNoise * 15}, ${28 + skyNoise * 20})`);
    bgGrad.addColorStop(0.5, '#020d0e');
    bgGrad.addColorStop(1, `rgb(${10 + skyNoise * 15}, ${32 + skyNoise * 20}, ${37 + skyNoise * 25})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Flow field visualization (subtle background pattern)
    ctx.globalAlpha = 0.02;
    for (let x = 0; x < width; x += 30) {
      for (let y = 0; y < height; y += 30) {
        const angle = noise.fbm(x * 0.005 + time * 0.0001, y * 0.005, 2) * Math.PI * 2;
        const length = 15;

        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
        ctx.strokeStyle = 'rgba(135, 206, 235, 0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Draw mist clouds (background layer)
    particles.filter(p => p.type === 'mist').sort((a, b) => b.z - a.z).forEach(p => {
      const noiseVal = noise.fbm(time * 0.0001 + p.noiseOffset, p.y * 0.002, 2);
      p.x += p.speed + noiseVal * 0.5;

      if (p.x > width + p.size) {
        p.x = -p.size;
        p.y = Math.random() * height;
      }

      const parallax = getParallaxOffset(p.z, time);
      const x = p.x + parallax.x;
      const y = p.y + parallax.y + noiseVal * 30;

      // Organic cloud shape using multiple circles
      for (let i = 0; i < 5; i++) {
        const offsetX = noise.noise2D(i * 10, p.noiseOffset) * p.size * 0.4;
        const offsetY = noise.noise2D(p.noiseOffset, i * 10) * p.size * 0.2;
        const subSize = p.size * (0.4 + Math.random() * 0.3);

        const mistGrad = ctx.createRadialGradient(
          x + offsetX, y + offsetY, 0,
          x + offsetX, y + offsetY, subSize
        );
        mistGrad.addColorStop(0, `rgba(176, 224, 230, ${p.opacity})`);
        mistGrad.addColorStop(0.5, `rgba(135, 206, 235, ${p.opacity * 0.5})`);
        mistGrad.addColorStop(1, 'transparent');

        ctx.fillStyle = mistGrad;
        ctx.beginPath();
        ctx.ellipse(x + offsetX, y + offsetY, subSize, subSize * 0.5, noiseVal * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Draw wind streaks
    particles.filter(p => p.type === 'streak').forEach(p => {
      const flowAngle = noise.fbm(p.x * 0.003 + time * 0.0001, p.y * 0.003, 2) * 0.5;
      p.x += p.speed * Math.cos(flowAngle);
      p.y += p.speed * Math.sin(flowAngle) * 0.3;

      if (p.x > width + p.length) {
        p.x = -p.length;
        p.y = Math.random() * height;
      }

      const parallax = getParallaxOffset(p.z, time);
      const startX = p.x + parallax.x;
      const startY = p.y + parallax.y;

      ctx.beginPath();
      ctx.moveTo(startX, startY);

      // Curved streak using noise
      const segments = 8;
      for (let i = 1; i <= segments; i++) {
        const t = i / segments;
        const segX = startX + p.length * t;
        const curveNoise = noise.noise2D(segX * 0.01 + time * 0.001, p.noiseOffset);
        const segY = startY + curveNoise * 30 * p.curve * Math.sin(t * Math.PI);
        ctx.lineTo(segX, segY);
      }

      const streakGrad = ctx.createLinearGradient(startX, startY, startX + p.length, startY);
      streakGrad.addColorStop(0, 'transparent');
      streakGrad.addColorStop(0.1, `rgba(224, 255, 255, ${p.opacity})`);
      streakGrad.addColorStop(0.9, `rgba(135, 206, 235, ${p.opacity})`);
      streakGrad.addColorStop(1, 'transparent');

      ctx.strokeStyle = streakGrad;
      ctx.lineWidth = 2;
      ctx.stroke();
    });

    // Draw wind particles with trails
    const windParticles = particles.filter(p => p.type === 'windParticle').sort((a, b) => b.z - a.z);
    windParticles.forEach(p => {
      // Flow field movement
      const flowAngle = noise.fbm(
        p.x * 0.005 + time * 0.0001,
        p.y * 0.005 + p.noiseOffset,
        3
      ) * Math.PI * 2;

      const speedMod = 1 - p.z * 0.5;
      p.x += Math.cos(flowAngle) * p.speed * speedMod;
      p.y += Math.sin(flowAngle) * p.speed * speedMod * 0.5;

      // Store trail
      p.trail.unshift({ x: p.x, y: p.y });
      if (p.trail.length > p.maxTrail) p.trail.pop();

      // Wrap around
      if (p.x > width + 20) { p.x = -20; p.trail = []; }
      if (p.x < -20) { p.x = width + 20; p.trail = []; }
      if (p.y > height + 20) { p.y = -20; p.trail = []; }
      if (p.y < -20) { p.y = height + 20; p.trail = []; }

      const parallax = getParallaxOffset(p.z, time);

      // Draw trail
      if (p.trail.length > 1) {
        ctx.beginPath();
        ctx.moveTo(p.trail[0].x + parallax.x, p.trail[0].y + parallax.y);

        for (let i = 1; i < p.trail.length; i++) {
          ctx.lineTo(p.trail[i].x + parallax.x, p.trail[i].y + parallax.y);
        }

        const trailGrad = ctx.createLinearGradient(
          p.trail[0].x + parallax.x, p.trail[0].y + parallax.y,
          p.trail[p.trail.length - 1].x + parallax.x, p.trail[p.trail.length - 1].y + parallax.y
        );
        trailGrad.addColorStop(0, `rgba(240, 255, 255, ${p.opacity})`);
        trailGrad.addColorStop(1, 'transparent');

        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = p.size * 0.5;
        ctx.stroke();
      }

      // Draw particle head
      const x = p.x + parallax.x;
      const y = p.y + parallax.y;

      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(240, 255, 255, ${p.opacity * 1.5})`;
      ctx.fill();
    });

    // Apply lighting
    const lights = [
      { x: width * 0.7, y: height * 0.2, radius: width * 0.5, intensity: 0.4 },
      { x: width * 0.2, y: height * 0.6, radius: width * 0.4, intensity: 0.3 }
    ];
    applyLighting(ctx, canvas, lights, 0.45);

    // Soft vignette
    const vignetteGrad = ctx.createRadialGradient(
      width / 2, height / 2, height * 0.3,
      width / 2, height / 2, width * 0.8
    );
    vignetteGrad.addColorStop(0, 'transparent');
    vignetteGrad.addColorStop(1, 'rgba(0, 15, 20, 0.4)');
    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, width, height);
  }, [getParallaxOffset, applyLighting]);

  // ============================================
  // SPACE ANIMATION - Cosmic Galaxy
  // ============================================
  const initSpace = useCallback((canvas) => {
    const particles = [];
    const width = canvas.width;
    const height = canvas.height;

    // Deep space stars - multiple layers for depth
    for (let layer = 0; layer < 5; layer++) {
      const count = 100 + layer * 30;
      for (let i = 0; i < count; i++) {
        const brightness = Math.random();
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          z: layer * 0.2,
          size: (0.5 + Math.random() * 2) * (1 - layer * 0.15),
          brightness,
          twinkleSpeed: 0.002 + Math.random() * 0.006,
          twinklePhase: Math.random() * Math.PI * 2,
          // Mix of blue, white, yellow, and some red stars
          hue: Math.random() < 0.5 ? 200 + Math.random() * 60 :
               Math.random() < 0.7 ? 30 + Math.random() * 40 :
               Math.random() * 30,
          saturation: 20 + Math.random() * 50,
          type: 'star'
        });
      }
    }

    // Nebula clouds - large colorful gas clouds
    const nebulaColors = [
      { hue: 280, sat: 70, light: 40 },  // Purple
      { hue: 320, sat: 60, light: 45 },  // Pink/Magenta
      { hue: 200, sat: 80, light: 35 },  // Blue
      { hue: 260, sat: 65, light: 38 },  // Violet
      { hue: 340, sat: 55, light: 42 },  // Rose
      { hue: 180, sat: 70, light: 30 },  // Teal
    ];

    for (let i = 0; i < 12; i++) {
      const color = nebulaColors[i % nebulaColors.length];
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 200 + Math.random() * 300,
        hue: color.hue + (Math.random() - 0.5) * 30,
        saturation: color.sat + (Math.random() - 0.5) * 20,
        lightness: color.light + (Math.random() - 0.5) * 15,
        opacity: 0.08 + Math.random() * 0.12,
        noiseOffset: Math.random() * 1000,
        driftSpeed: 0.05 + Math.random() * 0.1,
        pulsePhase: Math.random() * Math.PI * 2,
        type: 'nebula'
      });
    }

    // Galaxy center glow
    particles.push({
      x: width * 0.5,
      y: height * 0.5,
      type: 'galaxyCore'
    });

    // Bright prominent stars with cross flares
    for (let i = 0; i < 15; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 2 + Math.random() * 3,
        brightness: 0.8 + Math.random() * 0.2,
        twinkleSpeed: 0.003 + Math.random() * 0.004,
        twinklePhase: Math.random() * Math.PI * 2,
        hue: Math.random() < 0.6 ? 200 + Math.random() * 50 : 30 + Math.random() * 30,
        flareSize: 15 + Math.random() * 25,
        type: 'brightStar'
      });
    }

    // Cosmic dust particles floating
    for (let i = 0; i < 80; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 1 + Math.random() * 2,
        speedX: (Math.random() - 0.5) * 0.3,
        speedY: (Math.random() - 0.5) * 0.2,
        opacity: 0.3 + Math.random() * 0.4,
        hue: 250 + Math.random() * 60,
        type: 'dust'
      });
    }

    // Shooting star controller
    particles.push({
      active: false,
      cooldown: 100,
      type: 'shootingController'
    });

    return particles;
  }, []);

  const drawSpace = useCallback((ctx, canvas, particles, time) => {
    const noise = noiseRef.current;
    const width = canvas.width;
    const height = canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;

    // Beautiful deep space gradient background - centered
    const bgGrad = ctx.createRadialGradient(
      centerX, centerY, 0,
      centerX, centerY, Math.max(width, height)
    );
    bgGrad.addColorStop(0, '#1a0a2e');
    bgGrad.addColorStop(0.25, '#0f0520');
    bgGrad.addColorStop(0.5, '#0a0318');
    bgGrad.addColorStop(0.75, '#050210');
    bgGrad.addColorStop(1, '#020108');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Draw nebula clouds (background layer)
    particles.filter(p => p.type === 'nebula').forEach(p => {
      const pulse = Math.sin(time * 0.0003 + p.pulsePhase) * 0.15 + 0.85;
      const drift = noise.fbm(time * 0.00005 + p.noiseOffset, p.y * 0.001, 2);

      // Organic nebula shape
      ctx.save();
      ctx.globalAlpha = p.opacity * pulse;

      // Multiple overlapping gradient circles for soft nebula effect
      for (let layer = 0; layer < 4; layer++) {
        const offsetX = noise.noise2D(layer * 10 + p.noiseOffset, time * 0.0001) * 50;
        const offsetY = noise.noise2D(time * 0.0001, layer * 10 + p.noiseOffset) * 30;
        const layerSize = p.size * (1 - layer * 0.2);

        const nebulaGrad = ctx.createRadialGradient(
          p.x + offsetX + drift * 20, p.y + offsetY, 0,
          p.x + offsetX + drift * 20, p.y + offsetY, layerSize
        );

        const hueShift = layer * 15;
        nebulaGrad.addColorStop(0, `hsla(${p.hue + hueShift}, ${p.saturation}%, ${p.lightness + 10}%, 0.4)`);
        nebulaGrad.addColorStop(0.3, `hsla(${p.hue + hueShift + 10}, ${p.saturation - 10}%, ${p.lightness}%, 0.25)`);
        nebulaGrad.addColorStop(0.6, `hsla(${p.hue + hueShift - 10}, ${p.saturation - 20}%, ${p.lightness - 5}%, 0.1)`);
        nebulaGrad.addColorStop(1, 'transparent');

        ctx.fillStyle = nebulaGrad;
        ctx.beginPath();
        ctx.ellipse(
          p.x + offsetX + drift * 20,
          p.y + offsetY,
          layerSize,
          layerSize * 0.6,
          drift * 0.5,
          0, Math.PI * 2
        );
        ctx.fill();
      }

      ctx.restore();
    });

    // Galaxy core - central bright glow (perfectly centered)
    const coreParticle = particles.find(p => p.type === 'galaxyCore');
    if (coreParticle) {
      const corePulse = Math.sin(time * 0.001) * 0.1 + 0.9;
      const maxDim = Math.max(width, height);

      // Large outer purple/blue haze - fills container
      const outerHaze = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxDim * 0.7);
      outerHaze.addColorStop(0, `rgba(180, 120, 255, ${0.2 * corePulse})`);
      outerHaze.addColorStop(0.25, `rgba(140, 100, 220, ${0.12 * corePulse})`);
      outerHaze.addColorStop(0.5, `rgba(100, 80, 200, ${0.06 * corePulse})`);
      outerHaze.addColorStop(0.75, `rgba(60, 40, 150, ${0.02 * corePulse})`);
      outerHaze.addColorStop(1, 'transparent');
      ctx.fillStyle = outerHaze;
      ctx.fillRect(0, 0, width, height);

      // Middle warm glow
      const midGlow = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxDim * 0.35);
      midGlow.addColorStop(0, `rgba(255, 200, 150, ${0.4 * corePulse})`);
      midGlow.addColorStop(0.3, `rgba(255, 150, 100, ${0.2 * corePulse})`);
      midGlow.addColorStop(0.6, `rgba(200, 100, 80, ${0.08 * corePulse})`);
      midGlow.addColorStop(1, 'transparent');
      ctx.fillStyle = midGlow;
      ctx.fillRect(0, 0, width, height);

      // Bright center core
      const coreGlow = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxDim * 0.15);
      coreGlow.addColorStop(0, `rgba(255, 255, 250, ${1 * corePulse})`);
      coreGlow.addColorStop(0.2, `rgba(255, 250, 230, ${0.7 * corePulse})`);
      coreGlow.addColorStop(0.4, `rgba(255, 230, 200, ${0.4 * corePulse})`);
      coreGlow.addColorStop(0.7, `rgba(255, 200, 150, ${0.15 * corePulse})`);
      coreGlow.addColorStop(1, 'transparent');
      ctx.fillStyle = coreGlow;
      ctx.fillRect(0, 0, width, height);

      // Very bright white center point
      const centerPoint = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxDim * 0.03);
      centerPoint.addColorStop(0, `rgba(255, 255, 255, ${1 * corePulse})`);
      centerPoint.addColorStop(0.5, `rgba(255, 255, 240, ${0.6 * corePulse})`);
      centerPoint.addColorStop(1, 'transparent');
      ctx.fillStyle = centerPoint;
      ctx.beginPath();
      ctx.arc(centerX, centerY, maxDim * 0.03, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw cosmic dust
    particles.filter(p => p.type === 'dust').forEach(p => {
      p.x += p.speedX + noise.noise2D(time * 0.0001, p.y * 0.01) * 0.2;
      p.y += p.speedY + noise.noise2D(p.x * 0.01, time * 0.0001) * 0.1;

      // Wrap around
      if (p.x < -10) p.x = width + 10;
      if (p.x > width + 10) p.x = -10;
      if (p.y < -10) p.y = height + 10;
      if (p.y > height + 10) p.y = -10;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue}, 60%, 75%, ${p.opacity * 0.6})`;
      ctx.fill();
    });

    // Draw stars with twinkling
    particles.filter(p => p.type === 'star').forEach(p => {
      const parallax = getParallaxOffset(p.z, time);
      const x = p.x + parallax.x;
      const y = p.y + parallax.y;

      const twinkle = Math.sin(time * p.twinkleSpeed + p.twinklePhase);
      const alpha = (0.3 + twinkle * 0.3 + p.brightness * 0.4) * (1 - p.z * 0.3);
      const size = p.size * (0.7 + twinkle * 0.3);

      // Glow for brighter stars
      if (p.brightness > 0.5) {
        const glowGrad = ctx.createRadialGradient(x, y, 0, x, y, size * 5);
        glowGrad.addColorStop(0, `hsla(${p.hue}, ${p.saturation}%, 85%, ${alpha * 0.4})`);
        glowGrad.addColorStop(0.5, `hsla(${p.hue}, ${p.saturation}%, 70%, ${alpha * 0.15})`);
        glowGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = glowGrad;
        ctx.fillRect(x - size * 5, y - size * 5, size * 10, size * 10);
      }

      // Star core
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue}, ${Math.min(p.saturation, 40)}%, 95%, ${alpha})`;
      ctx.fill();
    });

    // Draw bright stars with cross flares
    particles.filter(p => p.type === 'brightStar').forEach(p => {
      const twinkle = Math.sin(time * p.twinkleSpeed + p.twinklePhase);
      const alpha = 0.7 + twinkle * 0.3;
      const size = p.size * (0.85 + twinkle * 0.15);
      const flareSize = p.flareSize * (0.9 + twinkle * 0.1);

      // Large glow
      const glowGrad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, size * 8);
      glowGrad.addColorStop(0, `hsla(${p.hue}, 70%, 90%, ${alpha * 0.6})`);
      glowGrad.addColorStop(0.3, `hsla(${p.hue}, 60%, 70%, ${alpha * 0.3})`);
      glowGrad.addColorStop(0.6, `hsla(${p.hue}, 50%, 50%, ${alpha * 0.1})`);
      glowGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(p.x - size * 8, p.y - size * 8, size * 16, size * 16);

      // Star core
      ctx.beginPath();
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue}, 30%, 98%, ${alpha})`;
      ctx.fill();

      // Cross flare
      ctx.save();
      ctx.globalAlpha = alpha * 0.5;

      // Horizontal flare
      const hFlare = ctx.createLinearGradient(p.x - flareSize, p.y, p.x + flareSize, p.y);
      hFlare.addColorStop(0, 'transparent');
      hFlare.addColorStop(0.4, `hsla(${p.hue}, 50%, 90%, 0.6)`);
      hFlare.addColorStop(0.5, `hsla(${p.hue}, 30%, 100%, 1)`);
      hFlare.addColorStop(0.6, `hsla(${p.hue}, 50%, 90%, 0.6)`);
      hFlare.addColorStop(1, 'transparent');
      ctx.fillStyle = hFlare;
      ctx.fillRect(p.x - flareSize, p.y - 1.5, flareSize * 2, 3);

      // Vertical flare
      const vFlare = ctx.createLinearGradient(p.x, p.y - flareSize, p.x, p.y + flareSize);
      vFlare.addColorStop(0, 'transparent');
      vFlare.addColorStop(0.4, `hsla(${p.hue}, 50%, 90%, 0.6)`);
      vFlare.addColorStop(0.5, `hsla(${p.hue}, 30%, 100%, 1)`);
      vFlare.addColorStop(0.6, `hsla(${p.hue}, 50%, 90%, 0.6)`);
      vFlare.addColorStop(1, 'transparent');
      ctx.fillStyle = vFlare;
      ctx.fillRect(p.x - 1.5, p.y - flareSize, 3, flareSize * 2);

      ctx.restore();
    });

    // Shooting star
    const controller = particles.find(p => p.type === 'shootingController');
    if (controller) {
      if (!controller.active) {
        controller.cooldown--;
        if (controller.cooldown <= 0 && Math.random() < 0.008) {
          controller.active = true;
          controller.x = Math.random() * width;
          controller.y = Math.random() * height * 0.5;
          controller.speedX = (Math.random() - 0.3) * 15;
          controller.speedY = Math.random() * 10 + 5;
          controller.life = 1;
          controller.trail = [];
        }
      } else {
        controller.trail.unshift({ x: controller.x, y: controller.y, life: controller.life });
        if (controller.trail.length > 30) controller.trail.pop();

        controller.x += controller.speedX;
        controller.y += controller.speedY;
        controller.life -= 0.015;

        if (controller.life > 0) {
          ctx.beginPath();
          controller.trail.forEach((point, i) => {
            if (i === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });

          const trailGrad = ctx.createLinearGradient(
            controller.x, controller.y,
            controller.trail[controller.trail.length - 1]?.x || controller.x,
            controller.trail[controller.trail.length - 1]?.y || controller.y
          );
          trailGrad.addColorStop(0, `rgba(255, 255, 255, ${controller.life})`);
          trailGrad.addColorStop(0.15, `rgba(200, 230, 255, ${controller.life * 0.7})`);
          trailGrad.addColorStop(0.5, `rgba(150, 180, 255, ${controller.life * 0.3})`);
          trailGrad.addColorStop(1, 'transparent');

          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.stroke();

          // Head glow
          const headGlow = ctx.createRadialGradient(controller.x, controller.y, 0, controller.x, controller.y, 20);
          headGlow.addColorStop(0, `rgba(255, 255, 255, ${controller.life})`);
          headGlow.addColorStop(0.3, `rgba(200, 220, 255, ${controller.life * 0.6})`);
          headGlow.addColorStop(0.6, `rgba(150, 180, 255, ${controller.life * 0.2})`);
          headGlow.addColorStop(1, 'transparent');
          ctx.fillStyle = headGlow;
          ctx.beginPath();
          ctx.arc(controller.x, controller.y, 20, 0, Math.PI * 2);
          ctx.fill();
        } else {
          controller.active = false;
          controller.cooldown = 80 + Math.random() * 120;
          controller.trail = [];
        }
      }
    }

    // Subtle vignette
    const vignetteGrad = ctx.createRadialGradient(
      centerX, centerY, height * 0.3,
      centerX, centerY, Math.max(width, height) * 0.75
    );
    vignetteGrad.addColorStop(0, 'transparent');
    vignetteGrad.addColorStop(0.7, 'rgba(10, 5, 25, 0.2)');
    vignetteGrad.addColorStop(1, 'rgba(5, 0, 15, 0.4)');
    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, width, height);
  }, [getParallaxOffset]);

  // ============================================
  // MAIN ANIMATION LOOP
  // ============================================
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    // Handle mouse movement for parallax
    const handleMouseMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      mouseRef.current = {
        x: (e.clientX - rect.left) / rect.width,
        y: (e.clientY - rect.top) / rect.height
      };
    };

    // Set canvas size with device pixel ratio
    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.scale(dpr, dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    canvas.addEventListener('mousemove', handleMouseMove);

    // Initialize particles
    const initFunctions = {
      earth: initEarth,
      water: initWater,
      fire: initFire,
      air: initAir,
      space: initSpace
    };

    const drawFunctions = {
      earth: drawEarth,
      water: drawWater,
      fire: drawFire,
      air: drawAir,
      space: drawSpace
    };

    particlesRef.current = initFunctions[element]?.(canvas) || [];
    const drawFunction = drawFunctions[element];

    // Animation loop
    let lastTime = 0;
    const animate = (timestamp) => {
      const deltaTime = timestamp - lastTime;
      lastTime = timestamp;
      timeRef.current = timestamp;

      // Get actual display size
      const displayWidth = canvas.width / (Math.min(window.devicePixelRatio || 1, 2));
      const displayHeight = canvas.height / (Math.min(window.devicePixelRatio || 1, 2));

      // Clear and draw
      ctx.clearRect(0, 0, displayWidth, displayHeight);

      if (drawFunction) {
        drawFunction(ctx, { width: displayWidth, height: displayHeight }, particlesRef.current, timestamp);
      }

      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);

    // Cleanup
    return () => {
      window.removeEventListener('resize', resizeCanvas);
      canvas.removeEventListener('mousemove', handleMouseMove);
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [element, initEarth, initWater, initFire, initAir, initSpace, drawEarth, drawWater, drawFire, drawAir, drawSpace]);

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 w-full h-full ${className}`}
      style={{ display: 'block' }}
    />
  );
};

export default ElementBackground;
