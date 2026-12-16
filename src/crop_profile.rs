//! Versioned, player-facing reference profile for the first enabled crop.
//! These are game design reference values, not guarantees for every plant.
//! Individual lottery values and health simulation remain separate systems.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct DimensionReference {
    pub metres: f64,
    pub label: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct ProductionReference {
    pub kilograms_per_plant_year: f64,
    pub plants_per_standard_parcel: u32,
    pub parcel_area_m2: f64,
    pub kilograms_per_standard_parcel_year: f64,
    pub simplified_harvests_per_year: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct MonthRange {
    pub minimum: u8,
    pub maximum: u8,
}

impl MonthRange {
    pub const fn midpoint(self) -> f64 {
        (self.minimum as f64 + self.maximum as f64) / 2.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct HeritagePlayerProfile {
    pub crop_code: &'static str,
    pub common_name: &'static str,
    pub cultivar: &'static str,
    pub botanical_name: &'static str,
    pub reference_height: DimensionReference,
    pub reference_width: DimensionReference,
    pub adult_production: ProductionReference,
    pub first_harvest_months: MonthRange,
    pub full_production_months: MonthRange,
    pub natural_life_design_years: f64,
    pub health_indicator_enabled: bool,
    pub individual_size_lottery_enabled: bool,
}

pub const HERITAGE_V1: HeritagePlayerProfile = HeritagePlayerProfile {
    crop_code: "raspberry_heritage",
    common_name: "Frambuesa",
    cultivar: "Heritage",
    botanical_name: "Rubus idaeus L.",
    // Midpoints of documented reference ranges used in the design sheet.
    reference_height: DimensionReference { metres: 2.0, label: "Altura de referencia" },
    reference_width: DimensionReference { metres: 1.25, label: "Extensión de referencia" },
    adult_production: ProductionReference {
        kilograms_per_plant_year: 2.5,
        plants_per_standard_parcel: 42,
        parcel_area_m2: 101.0,
        kilograms_per_standard_parcel_year: 105.0,
        simplified_harvests_per_year: 8,
    },
    first_harvest_months: MonthRange { minimum: 6, maximum: 12 },
    full_production_months: MonthRange { minimum: 18, maximum: 24 },
    natural_life_design_years: 10.0,
    // Do not expose fabricated health percentages or lottery limits.
    health_indicator_enabled: false,
    individual_size_lottery_enabled: false,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heritage_reference_values_are_consistent() {
        let p = HERITAGE_V1;
        assert_eq!(p.crop_code, "raspberry_heritage");
        assert!((p.reference_height.metres - 2.0).abs() < f64::EPSILON);
        assert!((p.reference_width.metres - 1.25).abs() < f64::EPSILON);
        assert!((p.adult_production.kilograms_per_plant_year
            * p.adult_production.plants_per_standard_parcel as f64
            - p.adult_production.kilograms_per_standard_parcel_year).abs() < f64::EPSILON);
        assert_eq!(p.first_harvest_months.midpoint(), 9.0);
        assert_eq!(p.full_production_months.midpoint(), 21.0);
        assert_eq!(p.adult_production.simplified_harvests_per_year, 8);
    }

    fn assert_incomplete_subsystems_remain_disabled(profile: HeritagePlayerProfile) {
        assert!(!profile.health_indicator_enabled);
        assert!(!profile.individual_size_lottery_enabled);
    }

    #[test]
    fn incomplete_subsystems_are_not_silently_enabled() {
        assert_incomplete_subsystems_remain_disabled(HERITAGE_V1);
    }
}
