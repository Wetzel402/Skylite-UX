export default defineNuxtPlugin(() => {
  const { armLoadingTimeout } = useGlobalLoading();
  armLoadingTimeout(8000);
});
