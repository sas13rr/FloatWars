export const NICKNAME_MAX_LENGTH = 36;
export const NICKNAME_RULE = 'Nick musi mieć 3–36 znaków. Możesz używać liter (w tym polskich), cyfr, spacji i znaków _ . -.';

export function normalizeNickname(value) {
  const name = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  return name.length >= 3 && name.length <= NICKNAME_MAX_LENGTH && /^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż0-9_. -]+$/.test(name)
    ? name : null;
}
