import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#17211D",
        sage: "#DDEBE2",
        mint: "#8ECDAA",
        cream: "#F7F8F5",
      },
      boxShadow: {
        soft: "0 18px 50px rgba(27, 48, 38, 0.10)",
      },
    },
  },
  plugins: [],
} satisfies Config;
