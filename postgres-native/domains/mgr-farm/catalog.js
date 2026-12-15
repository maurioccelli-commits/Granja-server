// Independent catalogue for Granja MGR. Never import the common CROPS catalogue.
const SPECIES = [
  ["orange_tree", "Naranjo", "orange_seed", "orange_fruit", "tree"],
  ["lemon_tree", "Limonero", "lemon_seed", "lemon_fruit", "tree"],
  ["pear_tree", "Peral", "pear_seed", "pear_fruit", "tree"],
  ["plum_tree", "Ciruelo", "plum_seed", "plum_fruit", "tree"],
  ["pomegranate_tree", "Granado", "pomegranate_seed", "pomegranate_fruit", "tree"],
  ["fig_tree", "Higuera", "fig_seed", "fig_fruit", "tree"],
  ["avocado_tree", "Aguacatero", "avocado_seed", "avocado_fruit", "tree"],
  ["papaya_plant", "Papaya", "papaya_seed", "papaya_fruit", "plant"],
  ["kiwi_vine", "Kiwi", "kiwi_seed", "kiwi_fruit", "vine"],
];

export const MGR_FARM_SPECIES = Object.freeze(SPECIES.map(
  ([code, name, seedCode, fruitCode, growthForm]) => Object.freeze({
    code, name, seedCode, fruitCode, growthForm,
  }),
));

export const MGR_FARM_SPECIES_BY_CODE = Object.freeze(
  Object.fromEntries(MGR_FARM_SPECIES.map((species) => [species.code, species])),
);

export const MGR_FARM_LIMITS = Object.freeze({
  parcelsPerPlayer: 10,
  // Growth, harvest intervals, yields and prices are intentionally undefined
  // until their game-economy values are approved.
});

export function getMgrFarmSpecies(code) {
  return typeof code === "string" ? MGR_FARM_SPECIES_BY_CODE[code] ?? null : null;
}
