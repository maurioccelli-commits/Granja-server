pub mod bootstrap;
pub mod crop_profile;
pub mod inventory;
pub mod agronomy;
pub mod heritage_simulation;
pub mod domain_worker;
pub mod worker;
pub mod worker_loop;
pub mod wholesale;
pub mod supply_purchase;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CropPhase { Acquired, Establishment, Juvenile, Productive, Retired }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cohort {
    pub quantity_planted: u32,
    pub quantity_active: u32,
    pub phase: CropPhase,
    pub planted_at: Option<DateTime<Utc>>,
    pub next_event_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DomainError {
    #[error("cohort is not acquired")]
    NotAcquired,
    #[error("invalid plant count")]
    InvalidPlantCount,
    #[error("harvest is not due")]
    HarvestNotDue,
    #[error("cohort is not productive")]
    NotProductive,
    #[error("invalid harvest quantity")]
    InvalidHarvestQuantity,
}

pub const FIRST_HARVEST_INTERVAL_REAL_SECONDS: i64 = 3_942_000; // 45.625 days (365 / 8)

impl Cohort {
    pub fn plant(&mut self, now: DateTime<Utc>) -> Result<(), DomainError> {
        if self.phase != CropPhase::Acquired { return Err(DomainError::NotAcquired); }
        if self.quantity_planted == 0 || self.quantity_active > self.quantity_planted {
            return Err(DomainError::InvalidPlantCount);
        }
        self.phase = CropPhase::Establishment;
        self.planted_at = Some(now);
        self.next_event_at = Some(now + Duration::seconds(FIRST_HARVEST_INTERVAL_REAL_SECONDS));
        Ok(())
    }

    pub fn mark_productive(&mut self) -> Result<(), DomainError> {
        if !matches!(self.phase, CropPhase::Establishment | CropPhase::Juvenile) {
            return Err(DomainError::NotProductive);
        }
        self.phase = CropPhase::Productive;
        Ok(())
    }

    pub fn harvest_due(&self, now: DateTime<Utc>) -> Result<(), DomainError> {
        if self.phase != CropPhase::Productive { return Err(DomainError::NotProductive); }
        match self.next_event_at {
            Some(due) if due <= now => Ok(()),
            _ => Err(DomainError::HarvestNotDue),
        }
    }
}

pub fn adult_parcel_yield_kg(plants: u32, kg_per_plant_year: f64) -> Result<f64, DomainError> {
    if plants == 0 || !kg_per_plant_year.is_finite() || kg_per_plant_year < 0.0 {
        return Err(DomainError::InvalidHarvestQuantity);
    }
    Ok(plants as f64 * kg_per_plant_year)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adult_yield_reference_is_105_kg() {
        let value = adult_parcel_yield_kg(42, 2.5).unwrap();
        assert!((value - 105.0).abs() < f64::EPSILON);
    }
    #[test]
    fn planting_starts_persistent_clock() {
        let now = Utc::now();
        let mut cohort = Cohort { quantity_planted: 42, quantity_active: 42, phase: CropPhase::Acquired, planted_at: None, next_event_at: None };
        cohort.plant(now).unwrap();
        assert_eq!(cohort.phase, CropPhase::Establishment);
        assert_eq!(cohort.planted_at, Some(now));
        assert_eq!(cohort.next_event_at, Some(now + Duration::seconds(FIRST_HARVEST_INTERVAL_REAL_SECONDS)));
    }
    #[test]
    fn cannot_harvest_before_productive_phase() {
        let cohort = Cohort { quantity_planted: 42, quantity_active: 42, phase: CropPhase::Establishment, planted_at: Some(Utc::now()), next_event_at: Some(Utc::now()) };
        assert_eq!(cohort.harvest_due(Utc::now()), Err(DomainError::NotProductive));
    }
}
