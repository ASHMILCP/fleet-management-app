import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "system-ui", "sans-serif"],
      },
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        primary: {
          50: "#eff6ff",
          100: "#dbeafe",
          500: "#3b82f6",
          600: "#2563eb",
          700: "#1d4ed8",
        },
        fp: {
          bgDetailed: "var(--fp-bg-detailed)",
          bgMinimal: "var(--fp-bg-minimal)",
          text: "var(--fp-text-primary)",
          muted: "var(--fp-text-secondary)",
          card: "var(--fp-card-bg)",
          border: "var(--fp-card-border)",
          hero: "var(--fp-hero-bg)",
          heroTile: "var(--fp-hero-tile)",
          heroLabel: "var(--fp-hero-label)",
          basic: "var(--fp-basic-pay)",
          incentive: "var(--fp-incentive)",
          incentiveText: "var(--fp-incentive-text)",
          tipBg: "var(--fp-tip-bg)",
          tipText: "var(--fp-tip-text)",
          successBg: "var(--fp-success-bg)",
          successText: "var(--fp-success-text)",
          navActiveBg: "var(--fp-nav-active-bg)",
          navActiveText: "var(--fp-nav-active-text)",
        },
      },
      borderRadius: {
        fpCard: "20px",
        fpTile: "12px",
      },
    },
  },
  plugins: [],
};
export default config;
