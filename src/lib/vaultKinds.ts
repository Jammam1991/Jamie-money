// What sort of thing a saved entry is. A login has a website, a username and a
// password; a PIN or a door code is just a name and a few digits. The kind
// only changes the words on screen and which boxes are shown — every kind is
// locked the same way, in the same three fields.
//
// Plain data with no server imports, so both the list and the Settings form
// can use it.

export const VAULT_KINDS = ["login", "pin", "code", "wifi", "account", "note"] as const;
export type VaultKind = (typeof VAULT_KINDS)[number];

export interface KindInfo {
  // On the filter chips and the little tag beside each name.
  label: string;
  plural: string;
  // The name box's example.
  example: string;
  // The main secret's name. Always shown, always required.
  secret: string;
  // The second locked box, if this kind has one (null hides it).
  username: string | null;
  // Whether a website box makes sense.
  url: boolean;
  // Digits-only keyboard on a phone.
  numeric: boolean;
  // The secret is a paragraph, not a line.
  multiline: boolean;
  // Offer "Make one" for this kind.
  generate: boolean;
}

export const KIND_INFO: Record<VaultKind, KindInfo> = {
  login: {
    label: "Login",
    plural: "Logins",
    example: "Chase Bank",
    secret: "Password",
    username: "Username or email",
    url: true,
    numeric: false,
    multiline: false,
    generate: true,
  },
  pin: {
    label: "PIN",
    plural: "PINs",
    example: "Debit card PIN",
    secret: "PIN",
    username: null,
    url: false,
    numeric: true,
    multiline: false,
    generate: false,
  },
  code: {
    label: "Code",
    plural: "Codes",
    example: "Garage door",
    secret: "Code",
    username: null,
    url: false,
    numeric: false,
    multiline: false,
    generate: false,
  },
  wifi: {
    label: "Wi-Fi",
    plural: "Wi-Fi",
    example: "Home Wi-Fi",
    secret: "Password",
    username: "Network name",
    url: false,
    numeric: false,
    multiline: false,
    generate: true,
  },
  account: {
    label: "Account #",
    plural: "Account #s",
    example: "Car insurance policy",
    secret: "Number",
    username: null,
    url: false,
    numeric: false,
    multiline: false,
    generate: false,
  },
  note: {
    label: "Note",
    plural: "Notes",
    example: "Safe combination",
    secret: "Note",
    username: null,
    url: false,
    numeric: false,
    multiline: true,
    generate: false,
  },
};

export function isVaultKind(v: unknown): v is VaultKind {
  return typeof v === "string" && (VAULT_KINDS as readonly string[]).includes(v);
}

// Anything unknown (or a row saved before kinds existed) reads as a login.
export function toKind(v: unknown): VaultKind {
  return isVaultKind(v) ? v : "login";
}
