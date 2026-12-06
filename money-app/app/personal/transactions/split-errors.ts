// Sentinel error codes returned by splitTransaction. Kept in a plain module
// (not in actions.ts, which is "use server" and only allows async exports)
// so both the server action and the client SplitEditor can import them.
export const SPLIT_ERR_ALREADY_PARENT = "already_split_parent";
export const SPLIT_ERR_ALREADY_CHILD = "already_a_split_child";
