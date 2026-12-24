import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#1c1915",
        paper: "#f6f1e8",
        card: "#fffdf8",
        line: "#ddd4c4",
        accent: "#9a3412",
      },
      fontFamily: {
        sans: ["var(--font-source)", "Georgia", "serif"],
        display: ["var(--font-fraunces)", "Georgia", "serif"],
      },
    },
  },
  plugins: [],
};

export default config;
