<template>
  <div class="auth-scene" aria-hidden="true">
    <div class="auth-scene__fx">
      <i class="glow glow--a"></i>
      <i class="glow glow--b"></i>
      <i class="glow glow--c"></i>
      <i class="wave wave--1"></i>
      <i class="wave wave--2"></i>
      <i class="wave wave--3"></i>
      <i class="grid"></i>
      <i class="pulse"></i>
    </div>
  </div>
</template>

<style scoped>
.auth-scene {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  background-color: #0b1220;
}

.auth-scene__fx {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.auth-scene__fx > i {
  display: block;
  position: absolute;
}

.glow {
  filter: blur(70px);
  border-radius: 50%;
}

.glow--a {
  width: 38vmax;
  height: 38vmax;
  top: -14vmax;
  left: -10vmax;
  background: #7ec4ff6b;
  animation: drift-a 24s ease-in-out infinite alternate;
}

.glow--b {
  width: 30vmax;
  height: 30vmax;
  top: 6vmax;
  right: -8vmax;
  background: #60e2c84d;
  animation: drift-b 30s ease-in-out infinite alternate;
}

.glow--c {
  width: 26vmax;
  height: 26vmax;
  bottom: -12vmax;
  left: 24%;
  background: #aa96ff42;
  animation: drift-c 36s ease-in-out infinite alternate;
}

.wave {
  width: 42vmax;
  height: 42vmax;
  margin: -21vmax 0 0 -21vmax;
  top: 48%;
  left: 50%;
  border: 1px solid #96cdff47;
  border-radius: 50%;
  animation: ripple 9s ease-out infinite;
}

.wave--2 { animation-delay: 3s; }
.wave--3 { animation-delay: 6s; }

.grid {
  inset: -12%;
  background-image:
    linear-gradient(#ffffff0f 1px, transparent 1px),
    linear-gradient(90deg, #ffffff0f 1px, transparent 1px);
  background-size: 46px 46px;
  mask-image: radial-gradient(circle at 50% 46%, #000 0%, transparent 72%);
  -webkit-mask-image: radial-gradient(circle at 50% 46%, #000 0%, transparent 72%);
  animation: grid-shift 28s linear infinite;
}

.pulse {
  width: 44vmax;
  height: 44vmax;
  margin: -22vmax 0 0 -22vmax;
  top: 46%;
  left: 50%;
  filter: blur(80px);
  background: #7ec4ff38;
  border-radius: 50%;
  animation: breathe 11s ease-in-out infinite;
}

@keyframes drift-a {
  from { transform: translate(0, 0) scale(1); }
  to { transform: translate(7vmax, 5vmax) scale(1.12); }
}
@keyframes drift-b {
  from { transform: translate(0, 0) scale(1.05); }
  to { transform: translate(-8vmax, 6vmax) scale(0.94); }
}
@keyframes drift-c {
  from { transform: translate(0, 0) scale(0.96); }
  to { transform: translate(-5vmax, -6vmax) scale(1.1); }
}
@keyframes ripple {
  0% { opacity: 0; transform: scale(0.3); }
  18% { opacity: 0.9; }
  to { opacity: 0; transform: scale(1.85); }
}
@keyframes grid-shift {
  to { background-position: 46px 46px, 46px 46px; }
}
@keyframes breathe {
  0%, to { opacity: 0.65; transform: scale(0.9); }
  50% { opacity: 1; transform: scale(1.06); }
}

@media (prefers-reduced-motion: reduce) {
  .auth-scene__fx > i { animation: none !important; }
}
</style>
