use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use thiserror::Error;
use uuid::Uuid;

/// Operational calendar values must come from an explicitly approved,
/// non-provisional crop ruleset. This module never supplies defaults.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CropCalendar {
    pub productive_phase_after_days: i64,
    pub first_harvest_after_days: i64,
    pub harvest_interval_days: i64,
    pub harvest_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedCropEvent {
    pub event_type: &'static str,
    pub sequence_no: i32,
    pub due_at: DateTime<Utc>,
    pub idempotency_key: String,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CalendarError {
    #[error("provisional rulesets cannot drive automatic crop events")]
    ProvisionalRuleset,
    #[error("approved ruleset is missing a required calendar parameter")]
    MissingParameter,
    #[error("calendar parameters must be positive integers")]
    InvalidParameter,
    #[error("calendar contains too many harvest events")]
    TooManyHarvests,
    #[error("calendar date is outside the supported range")]
    DateOutOfRange,
}

impl CropCalendar {
    /// Expected JSON keys: productive_phase_after_days,
    /// first_harvest_after_days, harvest_interval_days, harvest_count.
    pub fn from_ruleset(provisional: bool, parameters: &Value) -> Result<Self, CalendarError> {
        if provisional {
            return Err(CalendarError::ProvisionalRuleset);
        }

        let read_positive = |key: &str| -> Result<i64, CalendarError> {
            let value = parameters.get(key).ok_or(CalendarError::MissingParameter)?;
            let number = value.as_i64().ok_or(CalendarError::InvalidParameter)?;
            if number <= 0 {
                return Err(CalendarError::InvalidParameter);
            }
            Ok(number)
        };

        let harvest_count = parameters
            .get("harvest_count")
            .ok_or(CalendarError::MissingParameter)?
            .as_u64()
            .ok_or(CalendarError::InvalidParameter)?;
        if harvest_count == 0 {
            return Err(CalendarError::InvalidParameter);
        }
        let harvest_count = u32::try_from(harvest_count)
            .map_err(|_| CalendarError::TooManyHarvests)?;

        Ok(Self {
            productive_phase_after_days: read_positive("productive_phase_after_days")?,
            first_harvest_after_days: read_positive("first_harvest_after_days")?,
            harvest_interval_days: read_positive("harvest_interval_days")?,
            harvest_count,
        })
    }

    /// Produces deterministic event intents only. Persistence and execution
    /// belong to the transactional worker; no yield quantity is inferred here.
    pub fn plan_events(
        &self,
        cohort_id: Uuid,
        state_version: i64,
        planted_at: DateTime<Utc>,
    ) -> Result<Vec<PlannedCropEvent>, CalendarError> {
        if state_version <= 0 {
            return Err(CalendarError::InvalidParameter);
        }

        let mut events = Vec::new();
        events.try_reserve_exact(self.harvest_count as usize + 1)
            .map_err(|_| CalendarError::TooManyHarvests)?;
        let productive_at = planted_at
            .checked_add_signed(Duration::days(self.productive_phase_after_days))
            .ok_or(CalendarError::DateOutOfRange)?;
        events.push(PlannedCropEvent {
            event_type: "crop.phase.productive",
            sequence_no: 0,
            due_at: productive_at,
            idempotency_key: format!("crop:{cohort_id}:v{state_version}:productive"),
        });

        for sequence in 1..=self.harvest_count {
            let offset = self.first_harvest_after_days
                .checked_add(self.harvest_interval_days.saturating_mul(i64::from(sequence - 1)))
                .ok_or(CalendarError::DateOutOfRange)?;
            let due_at = planted_at
                .checked_add_signed(Duration::days(offset))
                .ok_or(CalendarError::DateOutOfRange)?;
            events.push(PlannedCropEvent {
                event_type: "crop.harvest.due",
                sequence_no: i32::try_from(sequence).map_err(|_| CalendarError::TooManyHarvests)?,
                due_at,
                idempotency_key: format!("crop:{cohort_id}:v{state_version}:harvest:{sequence}"),
            });
        }
        Ok(events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn approved_parameters() -> Value {
        json!({
            "productive_phase_after_days": 300,
            "first_harvest_after_days": 270,
            "harvest_interval_days": 45,
            "harvest_count": 8
        })
    }

    #[test]
    fn provisional_ruleset_cannot_activate_calendar() {
        assert_eq!(
            CropCalendar::from_ruleset(true, &approved_parameters()),
            Err(CalendarError::ProvisionalRuleset)
        );
    }

    #[test]
    fn missing_or_non_positive_values_are_rejected() {
        assert_eq!(
            CropCalendar::from_ruleset(false, &json!({})),
            Err(CalendarError::MissingParameter)
        );
        assert_eq!(
            CropCalendar::from_ruleset(false, &json!({
                "productive_phase_after_days": 300,
                "first_harvest_after_days": 0,
                "harvest_interval_days": 45,
                "harvest_count": 8
            })),
            Err(CalendarError::InvalidParameter)
        );
    }

    #[test]
    fn approved_calendar_generates_stable_intents_without_yields() {
        let calendar = CropCalendar::from_ruleset(false, &approved_parameters()).unwrap();
        let cohort_id = Uuid::nil();
        let planted_at = DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let first = calendar.plan_events(cohort_id, 1, planted_at).unwrap();
        let second = calendar.plan_events(cohort_id, 1, planted_at).unwrap();

        assert_eq!(first, second);
        assert_eq!(first.len(), 9);
        assert_eq!(first[0].event_type, "crop.phase.productive");
        assert_eq!(first[1].sequence_no, 1);
        assert_eq!(first[1].due_at, planted_at + Duration::days(270));
        assert_eq!(first[8].sequence_no, 8);
        assert_eq!(first[8].due_at, planted_at + Duration::days(585));
        assert!(first.iter().all(|event| event.idempotency_key.contains("v1")));
    }
}
