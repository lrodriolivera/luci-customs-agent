// Misma politica que el servidor (backend/src/utils/passwordPolicy.js).
export const MIN_PASSWORD = 10

export const cumplePolitica = (password) =>
  password.length >= MIN_PASSWORD && password.length <= 128 && /[A-Za-z]/.test(password) && /\d/.test(password)
