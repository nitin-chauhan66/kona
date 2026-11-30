export function enableDialogLightDismissFallback(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;

  let pressedOutside = false;
  const isOutside = (event: PointerEvent): boolean => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };

  dialog.addEventListener('pointerdown', (event) => {
    pressedOutside = isOutside(event);
  });
  dialog.addEventListener('pointerup', (event) => {
    const shouldClose = pressedOutside && isOutside(event);
    pressedOutside = false;
    if (shouldClose) dialog.close();
  });
  dialog.addEventListener('pointercancel', () => {
    pressedOutside = false;
  });
}
