// Keys pressed while an IME converts text (Japanese, Chinese, Korean) belong to the IME: Enter
// picks a candidate, Esc cancels it. Safari reports isComposing false on that Enter, but still
// gives it keyCode 229.
export function composing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}
