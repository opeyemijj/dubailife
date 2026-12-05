// The fast-food kitchens you can work in (src/data/games/kitchens.json): ids, and where each one is.
import KITCHENS from "@/data/games/kitchens.json";

export const KITCHEN_IDS = Object.keys(KITCHENS.kitchens) as Array<keyof typeof KITCHENS.kitchens>;
/** The game's page for a kitchen. */
export const kitchenHref = (id: string) => `/kitchen/${id}`;
