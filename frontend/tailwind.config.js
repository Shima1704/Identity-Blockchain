/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    // Các bảng nhãn/màu (ví dụ INTEGRITY_LABEL) nằm trong services.
    "./src/services/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Trắng/đen đọc từ biến CSS để trang người dùng đổi được giao diện sáng/tối (globals.css).
        // Mặc định vẫn là trắng/đen thật, nên trang quản trị không đổi.
        white: "rgb(var(--c-white) / <alpha-value>)",
        black: "rgb(var(--c-black) / <alpha-value>)",
        // Các lớp nền tối của trang người dùng (trước đây viết cứng #0a0a0a, #0f0f0f, #1A1A1A…).
        panel: {
          DEFAULT: "rgb(var(--c-panel) / <alpha-value>)",
          2: "rgb(var(--c-panel-2) / <alpha-value>)",
          3: "rgb(var(--c-panel-3) / <alpha-value>)",
          ok: "rgb(var(--c-panel-ok) / <alpha-value>)",
        },
        link: {
          DEFAULT: "rgb(var(--c-link) / <alpha-value>)",
          soft: "rgb(var(--c-link-soft) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "#1a6ef5",
          dark: "#1558c0",
          light: "#e8f0fe",
        },
        success: {
          DEFAULT: "#36a420",
          dark: "#2d8a1a",
        },
        vnchain: {
          blue: "#1a6ef5",
          gold: "#f5a623",
          bg: "#f0f2f5",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
