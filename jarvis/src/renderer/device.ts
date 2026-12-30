// Which device the interface is running on. Decided once, before anything is drawn.
export const phone = typeof window === "undefined" ? undefined : window.jarvis?.phone;
export const here = phone ? "phone" : "computer";
/** Phones are narrow in portrait; a phone on its side, or a tablet, is not. */
export const narrow = () => matchMedia("(max-width: 700px)").matches;
