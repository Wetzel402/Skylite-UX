export default defineAppConfig({
  // https://ui.nuxt.com/getting-started/theme#design-system
  ui: {
    colors: {
      primary: "cyan",
      secondary: "blue",
      neutral: "slate",
    },
    button: {
      defaultVariants: {},
    },
    toaster: {
      slots: {
        viewport: "z-[120]",
      },
      defaultVariants: {
        position: "bottom-center",
      },
    },
  },
});
