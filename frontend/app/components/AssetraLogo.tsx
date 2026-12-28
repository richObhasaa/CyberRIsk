import Link from "next/link";

export interface AssetraLogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  href?: string;
  className?: string;
}

const SIZE_CONFIG = {
  sm: { icon: 20, text: "text-sm" },
  md: { icon: 24, text: "text-base" },
  lg: { icon: 28, text: "text-lg" },
} as const;

export function AssetraLogo({
  size = "md",
  showWordmark = true,
  href,
  className = "",
}: AssetraLogoProps) {
  const { icon, text } = SIZE_CONFIG[size];

  const content = (
    <>
      <svg
        width={icon}
        height={icon}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M12 2.25L20 5.75V12.1C20 16.75 16.55 20.4 12 21.75C7.45 20.4 4 16.75 4 12.1V5.75L12 2.25Z"
          fill="#3d0be0"
          fillOpacity="0.18"
          stroke="#B19EEF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M12 6.75L16.25 11.75L12 17.25L7.75 11.75L12 6.75Z"
          fill="#3d0be0"
          fillOpacity="0.35"
          stroke="#B19EEF"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <line
          x1="12"
          y1="2.25"
          x2="12"
          y2="6.75"
          stroke="#B19EEF"
          strokeWidth="1.1"
          strokeOpacity="0.45"
        />
        <line
          x1="4"
          y1="5.75"
          x2="7.75"
          y2="11.75"
          stroke="#B19EEF"
          strokeWidth="1.1"
          strokeOpacity="0.45"
        />
        <line
          x1="20"
          y1="5.75"
          x2="16.25"
          y2="11.75"
          stroke="#B19EEF"
          strokeWidth="1.1"
          strokeOpacity="0.45"
        />
        <circle cx="12" cy="11.75" r="1.4" fill="#B19EEF" />
      </svg>
      {showWordmark && (
        <span
          className={`font-display font-bold tracking-[-0.02em] text-white ${text}`}
        >
          Assetra
        </span>
      )}
    </>
  );

  const classes = `inline-flex items-center gap-2 select-none ${className}`.trim();

  if (href) {
    return (
      <Link
        href={href}
        aria-label={!showWordmark ? "Assetra" : undefined}
        className={`${classes} rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B19EEF]/60`}
      >
        {content}
      </Link>
    );
  }

  return (
    <span
      role={!showWordmark ? "img" : undefined}
      aria-label={!showWordmark ? "Assetra" : undefined}
      className={classes}
    >
      {content}
    </span>
  );
}

export default AssetraLogo;
