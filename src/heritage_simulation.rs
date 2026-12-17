//! Deterministic first-version model for the Heritage parcel cycle.
//! The parcel is the unit of management; the 42 plants are not exposed as
//! individually managed production units.

use chrono::{DateTime, Duration, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const GAME_DAYS_PER_REAL_YEAR: f64 = 3.0;
pub const REAL_YEARS_PER_CYCLE: f64 = 10.0;
pub const CYCLE_GAME_DAYS: f64 = GAME_DAYS_PER_REAL_YEAR * REAL_YEARS_PER_CYCLE;
pub const REAL_DAYS_PER_YEAR: f64 = 365.0;
pub const HARVESTS_PER_REAL_YEAR: u32 = 8;
pub const HARVEST_INTERVAL_REAL_DAYS: f64 = REAL_DAYS_PER_YEAR / HARVESTS_PER_REAL_YEAR as f64;
pub const HARVEST_INTERVAL_GAME_DAYS: f64 = GAME_DAYS_PER_REAL_YEAR / HARVESTS_PER_REAL_YEAR as f64;
pub const HARVESTS_PER_CYCLE: u32 = HARVESTS_PER_REAL_YEAR * REAL_YEARS_PER_CYCLE as u32;
/// Exact real-time interval between harvests: 45.625 days (3,942,000 seconds).
pub const HARVEST_INTERVAL_SECONDS: i64 = 3_942_000;

/// Returns the UTC due time for a one-based harvest sequence. The first
/// harvest closes one full interval after transplant; no extra waiting period
/// or calendar-month approximation is introduced.
pub fn harvest_due_at(
    transplanted_at: DateTime<Utc>,
    sequence_no: u32,
) -> Result<DateTime<Utc>, SimulationError> {
    if sequence_no == 0 || sequence_no > HARVESTS_PER_CYCLE {
        return Err(SimulationError::InvalidProductionWindow);
    }
    let seconds = HARVEST_INTERVAL_SECONDS
        .checked_mul(i64::from(sequence_no))
        .ok_or(SimulationError::InvalidProductionWindow)?;
    Ok(transplanted_at + Duration::seconds(seconds))
}

/// One immutable calendar entry in the parcel's ten-year harvest plan.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct HarvestScheduleEntry {
    pub sequence_no: u32,
    pub scheduled_at: DateTime<Utc>,
    pub start_game_day: f64,
    pub end_game_day: f64,
}

/// Builds the complete 80-event calendar from the actual transplant timestamp.
/// This is a pure planning function: it does not write database events, create
/// fruit, or bypass the provisional-ruleset gate in the domain worker.
pub fn harvest_schedule(
    transplanted_at: DateTime<Utc>,
) -> Result<Vec<HarvestScheduleEntry>, SimulationError> {
    (1..=HARVESTS_PER_CYCLE)
        .map(|sequence_no| {
            let (start_game_day, end_game_day) = harvest_window(sequence_no - 1)?;
            Ok(HarvestScheduleEntry {
                sequence_no,
                scheduled_at: harvest_due_at(transplanted_at, sequence_no)?,
                start_game_day,
                end_game_day,
            })
        })
        .collect()
}

/// Returns the production window for a zero-based harvest number. The first
/// window begins on transplant day; the first harvest closes one full interval
/// later. Eight equal intervals cover each 365-day real year.
pub fn harvest_window(index: u32) -> Result<(f64, f64), SimulationError> {
    if index >= HARVESTS_PER_CYCLE {
        return Err(SimulationError::InvalidProductionWindow);
    }
    let start = index as f64 * HARVEST_INTERVAL_GAME_DAYS;
    let end = (index + 1) as f64 * HARVEST_INTERVAL_GAME_DAYS;
    Ok((start, end))
}
pub const ADULT_PARCEL_KG_PER_REAL_YEAR: f64 = 105.0;
pub const ADULT_KG_PER_GAME_DAY: f64 = ADULT_PARCEL_KG_PER_REAL_YEAR / GAME_DAYS_PER_REAL_YEAR;
pub fn sale_price_mgr_per_kg() -> Decimal { Decimal::new(9105, 3) }
pub fn staff_profit_share() -> Decimal { Decimal::new(1, 1) }

/// Approved piecewise production-capacity curve, expressed as
/// (elapsed game days, productive capacity percent).
const CAPACITY_KNOTS: [(f64, f64); 7] = [
    (0.0, 15.0),
    (3.0, 95.0),
    (6.0, 100.0),
    (21.0, 100.0),
    (24.0, 80.0),
    (27.0, 70.0),
    (30.0, 40.0),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HealthBand {
    Excellent,
    Good,
    Compromised,
    Critical,
    Dead,
}

impl HealthBand {
    pub const fn multiplier(self) -> f64 {
        match self {
            Self::Excellent => 1.0,
            Self::Good => 0.8,
            Self::Compromised => 0.6,
            Self::Critical => 0.3,
            Self::Dead => 0.0,
        }
    }
}

/// The player sees one aggregate health value for the whole parcel.
pub fn health_band(health_percent: u8) -> Result<HealthBand, SimulationError> {
    match health_percent {
        90..=100 => Ok(HealthBand::Excellent),
        70..=89 => Ok(HealthBand::Good),
        40..=69 => Ok(HealthBand::Compromised),
        1..=39 => Ok(HealthBand::Critical),
        0 => Ok(HealthBand::Dead),
        _ => Err(SimulationError::InvalidHealth),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CycleStatus {
    Active,
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ParcelCycle {
    pub elapsed_game_days: f64,
    pub health_percent: u8,
    pub status: CycleStatus,
}

impl ParcelCycle {
    pub fn new() -> Self {
        Self {
            elapsed_game_days: 0.0,
            health_percent: 100,
            status: CycleStatus::Active,
        }
    }

    /// Advances monotonically. The cycle is closed at day 30 and never
    /// generates production beyond that boundary.
    pub fn advance_to(&mut self, elapsed_game_days: f64) -> Result<CycleStatus, SimulationError> {
        if !elapsed_game_days.is_finite()
            || elapsed_game_days < self.elapsed_game_days
            || elapsed_game_days < 0.0
        {
            return Err(SimulationError::InvalidClock);
        }
        self.elapsed_game_days = elapsed_game_days.min(CYCLE_GAME_DAYS);
        if self.elapsed_game_days >= CYCLE_GAME_DAYS {
            self.status = CycleStatus::Finished;
        }
        Ok(self.status)
    }

    pub fn set_health(&mut self, health_percent: u8) -> Result<(), SimulationError> {
        health_band(health_percent)?;
        self.health_percent = health_percent;
        Ok(())
    }

    pub fn health_band(&self) -> HealthBand {
        // ParcelCycle can only be constructed with a valid value through its
        // public methods; new() starts at 100.
        health_band(self.health_percent).unwrap_or(HealthBand::Dead)
    }
}

impl Default for ParcelCycle {
    fn default() -> Self { Self::new() }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum SimulationError {
    #[error("health must be between 0 and 100")]
    InvalidHealth,
    #[error("cycle clock must be finite and cannot move backwards")]
    InvalidClock,
    #[error("production interval must be finite, positive and within the 30-day cycle")]
    InvalidProductionWindow,
    #[error("cannot produce after the parcel cycle has finished")]
    CycleFinished,
    #[error("financial inputs cannot be negative")]
    InvalidFinancialInput,
}

/// Productive capacity at an elapsed game-day position, interpolated
/// continuously between the approved curve's anchor points.
pub fn productive_capacity_percent(elapsed_game_days: f64) -> Result<f64, SimulationError> {
    if !elapsed_game_days.is_finite() || !(0.0..=CYCLE_GAME_DAYS).contains(&elapsed_game_days) {
        return Err(SimulationError::InvalidProductionWindow);
    }
    for pair in CAPACITY_KNOTS.windows(2) {
        let (left_day, left_value) = pair[0];
        let (right_day, right_value) = pair[1];
        if elapsed_game_days <= right_day {
            let ratio = (elapsed_game_days - left_day) / (right_day - left_day);
            return Ok(left_value + (right_value - left_value) * ratio);
        }
    }
    Ok(CAPACITY_KNOTS[CAPACITY_KNOTS.len() - 1].1)
}

/// Integrates the capacity curve exactly over a harvest window. The first
/// window starts on transplant day; no additional waiting-period offset applies.
fn integrated_capacity_percent_days(start_day: f64, end_day: f64) -> Result<f64, SimulationError> {
    if !start_day.is_finite()
        || !end_day.is_finite()
        || start_day < 0.0
        || end_day > CYCLE_GAME_DAYS
        || end_day <= start_day
    {
        return Err(SimulationError::InvalidProductionWindow);
    }

    let mut boundaries = vec![start_day];
    boundaries.extend(
        CAPACITY_KNOTS.iter()
            .map(|(day, _)| *day)
            .filter(|day| *day > start_day && *day < end_day),
    );
    boundaries.push(end_day);

    let mut area = 0.0;
    for window in boundaries.windows(2) {
        let left = productive_capacity_percent(window[0])?;
        let right = productive_capacity_percent(window[1])?;
        area += (left + right) * 0.5 * (window[1] - window[0]);
    }
    Ok(area)
}

/// Calculates parcel kilograms for one of the calendar's harvest intervals.
pub fn harvest_quantity_kg(
    start_day: f64,
    end_day: f64,
    parcel_health_percent: u8,
    cycle_status: CycleStatus,
) -> Result<f64, SimulationError> {
    // The final scheduled harvest is due at the exact cycle boundary.
    // A clock updater may mark the cohort finished before its worker claims
    // that already-due event, so permit only the final [29.625, 30.0] window
    // after closure. The integration bounds still prohibit any post-day-30
    // production.
    let is_final_boundary_window =
        (start_day - (CYCLE_GAME_DAYS - HARVEST_INTERVAL_GAME_DAYS)).abs() < 1e-12
            && (end_day - CYCLE_GAME_DAYS).abs() < 1e-12;
    // Validate the interval before applying lifecycle status so malformed
    // post-cycle windows consistently report InvalidProductionWindow.
    let capacity_area = integrated_capacity_percent_days(start_day, end_day)?;
    if cycle_status == CycleStatus::Finished && !is_final_boundary_window {
        return Err(SimulationError::CycleFinished);
    }
    let health = health_band(parcel_health_percent)?;
    Ok(capacity_area / 100.0 * ADULT_KG_PER_GAME_DAY * health.multiplier())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FinancialResult {
    pub revenue_mgr: Decimal,
    pub operating_expenses_mgr: Decimal,
    pub profit_before_staff_mgr: Decimal,
    pub staff_share_mgr: Decimal,
    pub player_profit_mgr: Decimal,
}

/// Settles one accounting period. Callers must pass only confirmed sold kilos
/// and expenses actually posted to the ledger; harvested but unsold fruit is
/// not revenue.
pub fn calculate_financial_result(
    confirmed_sold_kg: Decimal,
    operating_expenses_mgr: Decimal,
) -> Result<FinancialResult, SimulationError> {
    if confirmed_sold_kg < Decimal::ZERO || operating_expenses_mgr < Decimal::ZERO {
        return Err(SimulationError::InvalidFinancialInput);
    }
    let revenue_mgr = (confirmed_sold_kg * sale_price_mgr_per_kg()).round_dp(9);
    let profit_before_staff_mgr = revenue_mgr - operating_expenses_mgr;
    let staff_share_mgr = if profit_before_staff_mgr > Decimal::ZERO {
        (profit_before_staff_mgr * staff_profit_share()).round_dp(9)
    } else {
        Decimal::ZERO
    };
    let player_profit_mgr = profit_before_staff_mgr - staff_share_mgr;
    Ok(FinancialResult {
        revenue_mgr,
        operating_expenses_mgr,
        profit_before_staff_mgr,
        staff_share_mgr,
        player_profit_mgr,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approved_health_bands_and_multipliers_are_exact() {
        assert_eq!(health_band(100).unwrap(), HealthBand::Excellent);
        assert_eq!(health_band(90).unwrap().multiplier(), 1.0);
        assert_eq!(health_band(89).unwrap().multiplier(), 0.8);
        assert_eq!(health_band(70).unwrap(), HealthBand::Good);
        assert_eq!(health_band(69).unwrap().multiplier(), 0.6);
        assert_eq!(health_band(40).unwrap(), HealthBand::Compromised);
        assert_eq!(health_band(39).unwrap().multiplier(), 0.3);
        assert_eq!(health_band(1).unwrap(), HealthBand::Critical);
        assert_eq!(health_band(0).unwrap(), HealthBand::Dead);
        assert_eq!(health_band(101), Err(SimulationError::InvalidHealth));
    }

    #[test]
    fn approved_capacity_curve_interpolates_without_yearly_jumps() {
        assert_eq!(productive_capacity_percent(0.0).unwrap(), 15.0);
        assert_eq!(productive_capacity_percent(1.5).unwrap(), 55.0);
        assert_eq!(productive_capacity_percent(3.0).unwrap(), 95.0);
        assert_eq!(productive_capacity_percent(4.5).unwrap(), 97.5);
        assert_eq!(productive_capacity_percent(12.0).unwrap(), 100.0);
        assert_eq!(productive_capacity_percent(22.5).unwrap(), 90.0);
        assert_eq!(productive_capacity_percent(25.5).unwrap(), 75.0);
        assert_eq!(productive_capacity_percent(28.5).unwrap(), 55.0);
        assert_eq!(productive_capacity_percent(30.0).unwrap(), 40.0);
    }

    #[test]
    fn eight_harvest_windows_cover_each_365_day_year_and_eighty_cover_cycle() {
        assert!((HARVEST_INTERVAL_REAL_DAYS - 45.625).abs() < 1e-12);
        assert_eq!(HARVESTS_PER_CYCLE, 80);
        let first = harvest_window(0).unwrap();
        assert_eq!(first, (0.0, HARVEST_INTERVAL_GAME_DAYS));
        let eighth = harvest_window(7).unwrap();
        assert!((eighth.1 - GAME_DAYS_PER_REAL_YEAR).abs() < 1e-12);
        assert_eq!(harvest_window(80), Err(SimulationError::InvalidProductionWindow));

        let mut total = 0.0;
        for index in 0..HARVESTS_PER_CYCLE {
            let (start, end) = harvest_window(index).unwrap();
            total += harvest_quantity_kg(start, end, 100, CycleStatus::Active).unwrap();
        }
        assert!((total - 916.125).abs() < 1e-9);
    }

    #[test]
    fn harvest_due_times_use_exact_45_625_day_intervals_from_transplant() {
        let transplanted_at = DateTime::parse_from_rfc3339("2026-01-01T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let first = harvest_due_at(transplanted_at, 1).unwrap();
        assert_eq!(first, transplanted_at + Duration::seconds(3_942_000));
        let eighth = harvest_due_at(transplanted_at, 8).unwrap();
        assert_eq!(eighth, transplanted_at + Duration::days(365));
        let final_harvest = harvest_due_at(transplanted_at, 80).unwrap();
        assert_eq!(final_harvest, transplanted_at + Duration::days(3650));
        assert!(harvest_due_at(transplanted_at, 0).is_err());
        assert!(harvest_due_at(transplanted_at, 81).is_err());
    }

    #[test]
    fn complete_harvest_schedule_has_eighty_ordered_events_and_closes_at_year_ten() {
        let transplanted_at = DateTime::parse_from_rfc3339("2026-01-01T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let schedule = harvest_schedule(transplanted_at).unwrap();

        assert_eq!(schedule.len(), 80);
        assert_eq!(schedule.first().unwrap().sequence_no, 1);
        assert_eq!(schedule.first().unwrap().scheduled_at,
            transplanted_at + Duration::seconds(HARVEST_INTERVAL_SECONDS));
        assert_eq!(schedule.first().unwrap().start_game_day, 0.0);
        assert_eq!(schedule.last().unwrap().sequence_no, 80);
        assert_eq!(schedule.last().unwrap().scheduled_at,
            transplanted_at + Duration::days(3650));
        assert!((schedule.last().unwrap().end_game_day - CYCLE_GAME_DAYS).abs() < 1e-12);

        for pair in schedule.windows(2) {
            assert_eq!(pair[1].sequence_no, pair[0].sequence_no + 1);
            assert!(pair[1].scheduled_at > pair[0].scheduled_at);
            assert_eq!(pair[1].start_game_day, pair[0].end_game_day);
        }
    }

    #[test]
    fn parcel_health_scales_the_whole_parcel_not_individual_plants() {
        let excellent = harvest_quantity_kg(0.0, 0.375, 100, CycleStatus::Active).unwrap();
        let good = harvest_quantity_kg(0.0, 0.375, 89, CycleStatus::Active).unwrap();
        let compromised = harvest_quantity_kg(0.0, 0.375, 69, CycleStatus::Active).unwrap();
        let critical = harvest_quantity_kg(0.0, 0.375, 39, CycleStatus::Active).unwrap();
        let dead = harvest_quantity_kg(0.0, 0.375, 0, CycleStatus::Active).unwrap();
        assert!((good / excellent - 0.8).abs() < 1e-12);
        assert!((compromised / excellent - 0.6).abs() < 1e-12);
        assert!((critical / excellent - 0.3).abs() < 1e-12);
        assert_eq!(dead, 0.0);
    }

    #[test]
    fn cycle_closes_at_day_thirty_and_cannot_be_reopened_by_clock() {
        let mut cycle = ParcelCycle::new();
        assert_eq!(cycle.advance_to(29.99).unwrap(), CycleStatus::Active);
        assert_eq!(cycle.advance_to(30.0).unwrap(), CycleStatus::Finished);
        assert!(harvest_quantity_kg(29.625, 30.0, 100, cycle.status).is_ok(),
            "the already-scheduled final harvest remains processable at the exact cycle boundary");
        assert_eq!(
            harvest_quantity_kg(29.25, 29.625, 100, cycle.status),
            Err(SimulationError::CycleFinished)
        );
        assert_eq!(
            harvest_quantity_kg(29.625, 30.0001, 100, cycle.status),
            Err(SimulationError::InvalidProductionWindow)
        );
        assert_eq!(cycle.advance_to(30.0).unwrap(), CycleStatus::Finished);
        assert_eq!(cycle.advance_to(29.0), Err(SimulationError::InvalidClock));
    }

    #[test]
    fn financial_result_uses_confirmed_sales_and_positive_profit_share_only() {
        let result = calculate_financial_result(
            Decimal::new(110, 0),
            Decimal::new(400, 0),
        ).unwrap();
        assert_eq!(result.revenue_mgr, Decimal::new(100155, 2));
        assert_eq!(result.profit_before_staff_mgr, Decimal::new(60155, 2));
        assert_eq!(result.staff_share_mgr, Decimal::new(60155, 3));
        assert_eq!(result.player_profit_mgr, Decimal::new(541395, 3));

        let loss = calculate_financial_result(
            Decimal::new(1, 0),
            Decimal::new(20, 0),
        ).unwrap();
        assert_eq!(loss.staff_share_mgr, Decimal::ZERO);
        assert!(loss.player_profit_mgr < Decimal::ZERO);
    }
}
