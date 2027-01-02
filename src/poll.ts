/** Asks now and every `ms`, until the returned function is called. Made for effects. */
export const poll = <T>(
  ask: () => Promise<T>,
  onAnswer: (answer: T) => void,
  onError: (error: unknown) => void,
  ms = 1000,
) => {
  let active = true;
  const refresh = () =>
    void ask().then(answer => active && onAnswer(answer), onError);
  refresh();
  const timer = setInterval(refresh, ms);
  return () => {
    active = false;
    clearInterval(timer);
  };
};
