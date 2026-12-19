// Keep modal keyboard navigation local while allowing the browser to reveal offscreen controls.
export function cycleDialogFocus(event, dialog) {
  if (event.code !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return false;
  const fields = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"]):not(:disabled)')]
    .filter(field => !field.closest('[hidden]') && field.getClientRects().length);
  const index = fields.indexOf(document.activeElement);
  const next = index < 0 ? (event.shiftKey ? fields.length - 1 : 0)
    : (index + (event.shiftKey ? -1 : 1) + fields.length) % fields.length;
  event.preventDefault(); event.stopImmediatePropagation();
  fields[next]?.focus();
  return true;
}

export function restoreDialogFocus(previous, fallback) {
  const closingFocus = document.activeElement;
  requestAnimationFrame(() => {
    // A new dialog or a user action can move focus while the old panel is closing.
    if (document.activeElement !== closingFocus && document.activeElement !== document.body) return;
    const target = [previous, fallback].find(field => field?.isConnected && field !== document.body && !field.closest('[hidden],[inert]') && field.getClientRects().length);
    target?.focus({ preventScroll: true });
  });
}
