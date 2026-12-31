// Which device the interface is running on. Decided once, before anything is drawn.
export const phone = typeof window === "undefined" ? undefined : window.jarvis?.phone;
export const here = phone ? "phone" : "computer";
/** Phones are narrow in portrait; a phone on its side, or a tablet, is not. */
/** Too small for windows side by side: a phone, upright or on its side. One window fills the space and the others wait in a row. */
export const COMPACT = "(max-width: 700px), (max-height: 520px)";
export const compact = () => matchMedia(COMPACT).matches;
export const narrow = () => matchMedia("(max-width: 700px)").matches;
