// Independent Granja MGR catalogue. Never import the common CROPS catalogue.
const TREE_SPECIES = [
  ["orange_tree", "Naranjo", "orange_seed", "orange_fruit", "tree", null],
  ["lemon_tree", "Limonero", "lemon_seed", "lemon_fruit", "tree", null],
  ["pear_tree", "Peral", "pear_seed", "pear_fruit", "tree", null],
  ["plum_tree", "Ciruelo", "plum_seed", "plum_fruit", "tree", null],
  ["pomegranate_tree", "Granado", "pomegranate_seed", "pomegranate_fruit", "tree", null],
  ["fig_tree", "Higuera", "fig_seed", "fig_fruit", "tree", null],
  ["avocado_tree", "Aguacatero", "avocado_seed", "avocado_fruit", "tree", null],
  ["papaya_plant", "Papaya", "papaya_seed", "papaya_fruit", "plant", null],
  ["kiwi_vine", "Kiwi", "kiwi_seed", "kiwi_fruit", "vine", null],
];

const PLANT_SPECIES = [
  ["raspberry", "Frambuesa", "raspberry_seed", "raspberry_fruit", "cane", "supported_bed"],
  ["blackberry", "Zarzamora", "blackberry_seed", "blackberry_fruit", "bramble", "supported_bed"],
  ["blueberry", "Arándano", "blueberry_seed", "blueberry_fruit", "shrub", "acidic_bed"],
  ["currant", "Grosella", "currant_seed", "currant_fruit", "shrub", "shrub_rows"],
  ["agraz", "Agraz", "agraz_seed", "agraz_fruit", "shrub", "acidic_bed"],
  ["mortino", "Mortiño", "mortino_seed", "mortino_fruit", "shrub", "shrub_rows"],
  ["murtilla", "Murtilla", "murtilla_seed", "murtilla_fruit", "shrub", "shrub_rows"],
  ["maqui", "Maqui", "maqui_seed", "maqui_fruit", "large_shrub", "open_ground"],
  ["calafate", "Calafate", "calafate_seed", "calafate_fruit", "thorny_shrub", "open_ground"],
  ["rosehip", "Rosa mosqueta", "rosehip_seed", "rosehip_fruit", "thorny_shrub", "open_ground"],
  ["elderberry", "Saúco", "elderberry_seed", "elderberry_fruit", "large_shrub", "open_ground"],
  ["goldenberry", "Uchuva / uvilla", "goldenberry_seed", "goldenberry_fruit", "herb_shrub", "open_ground"],
  ["curuba", "Curuba", "curuba_seed", "curuba_fruit", "vine", "trellis"],
  ["granadilla", "Granadilla", "granadilla_seed", "granadilla_fruit", "vine", "trellis"],
  ["lulo", "Lulo / naranjilla", "lulo_seed", "lulo_fruit", "shrub", "open_ground"],
];

function freezeSpecies(rows, zone) {
  return Object.freeze(rows.map(([code, name, seedCode, fruitCode, growthForm, surfaceType]) =>
    Object.freeze({ code, name, seedCode, fruitCode, growthForm, zone, surfaceType })));
}

export const MGR_FARM_TREE_SPECIES = freezeSpecies(TREE_SPECIES, "tree_parcel");
export const MGR_FARM_PLANT_SPECIES = freezeSpecies(PLANT_SPECIES, "cultivation_surface");
export const MGR_FARM_SPECIES = Object.freeze([...MGR_FARM_TREE_SPECIES, ...MGR_FARM_PLANT_SPECIES]);
export const MGR_FARM_SPECIES_BY_CODE = Object.freeze(
  Object.fromEntries(MGR_FARM_SPECIES.map((species) => [species.code, species])),
);
export const MGR_FARM_TREE_SPECIES_BY_CODE = Object.freeze(
  Object.fromEntries(MGR_FARM_TREE_SPECIES.map((species) => [species.code, species])),
);
export const MGR_FARM_PLANT_SPECIES_BY_CODE = Object.freeze(
  Object.fromEntries(MGR_FARM_PLANT_SPECIES.map((species) => [species.code, species])),
);

// Five purchasable surface families. Capacities, dimensions, prices and crop
// compatibility refinements remain configurable/undefined until approved.
export const MGR_FARM_SURFACE_TYPES = Object.freeze([
  Object.freeze({ code: "supported_bed", name: "Camellón con soporte" }),
  Object.freeze({ code: "acidic_bed", name: "Camellón de suelo ácido" }),
  Object.freeze({ code: "shrub_rows", name: "Hileras de arbustos" }),
  Object.freeze({ code: "trellis", name: "Pérgola o espaldera" }),
  Object.freeze({ code: "open_ground", name: "Suelo abierto para plantas y arbustos" }),
]);

export const MGR_FARM_LIMITS = Object.freeze({
  treeParcelsPerPlayer: 10,
  // Surface capacities, growth durations, harvest intervals, yields and prices
  // are intentionally undefined until the game design is approved.
});

export function getMgrFarmSpecies(code) {
  return typeof code === "string" ? MGR_FARM_SPECIES_BY_CODE[code] ?? null : null;
}
export function getMgrFarmTreeSpecies(code) {
  return typeof code === "string" ? MGR_FARM_TREE_SPECIES_BY_CODE[code] ?? null : null;
}
export function getMgrFarmPlantSpecies(code) {
  return typeof code === "string" ? MGR_FARM_PLANT_SPECIES_BY_CODE[code] ?? null : null;
}
