export type Lang = "vi" | "en";
/** Chữ hiện cho người dùng, đủ mọi ngôn ngữ của app. */
export type Text = Readonly<Record<Lang, string>>;
