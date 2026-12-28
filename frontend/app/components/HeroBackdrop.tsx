export function HeroBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden bg-[#020403]"
    >
      {/* Animated atmospheric horizon rising from the bottom edge */}
      <div
        className="hero-silk-drift absolute -inset-x-[12%] -bottom-[14%] h-[88%]"
        style={{
          backgroundImage: [
            "radial-gradient(62% 56% at 50% 100%, rgba(177, 158, 239, 0.28) 0%, rgba(177, 158, 239, 0.08) 38%, transparent 65%)",
            "radial-gradient(52% 62% at 28% 96%, rgba(61, 11, 224, 0.34) 0%, rgba(61, 11, 224, 0.1) 42%, transparent 65%)",
            "radial-gradient(50% 58% at 74% 98%, rgba(111, 59, 232, 0.24) 0%, rgba(111, 59, 232, 0.08) 40%, transparent 65%)",
          ].join(", "),
          filter: "blur(36px)",
        }}
      />

      {/* Secondary static anchor glow to keep bottom horizon crisp */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: [
            "radial-gradient(75% 42% at 50% 102%, rgba(177, 158, 239, 0.16) 0%, rgba(61, 11, 224, 0.12) 34%, transparent 64%)",
            "linear-gradient(to top, rgba(61, 11, 224, 0.09) 0%, transparent 45%)",
          ].join(", "),
        }}
      />

      {/* Subtle fine grain via inline SVG turbulence */}
      <div
        className="absolute inset-0 opacity-[0.045] mix-blend-screen"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 240 240' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E")`,
          backgroundRepeat: "repeat",
          backgroundSize: "240px 240px",
        }}
      />

      {/* Left, right, and top vignettes */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: [
            "linear-gradient(to right, #020403 0%, transparent 18%, transparent 82%, #020403 100%)",
            "linear-gradient(to bottom, #020403 0%, transparent 28%)",
          ].join(", "),
        }}
      />
    </div>
  );
}

export default HeroBackdrop;
