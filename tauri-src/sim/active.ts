/** True on the `/sim` desktop and inside its window frames (`?sim=1`). */
export function simActive() {
  if (typeof location === "undefined") return false;
  if (new URLSearchParams(location.search).get("sim") === "1") return true;
  return /^\/sim\/?$/.test(location.pathname);
}
