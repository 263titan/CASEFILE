use serde::{Deserialize, Serialize};

pub const MAX_CORRELATION_INPUTS: usize = 500;
pub const MAX_TITLE_BYTES: usize = 16_384;
pub const MAX_TAGS: usize = 64;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceRecord {
    pub id: String,
    pub source_id: String,
    pub title: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ValidationError {
    TooManyRecords,
    EmptyId { index: usize },
    DuplicateId { index: usize },
    EmptySourceId { index: usize },
    EmptyTitle { index: usize },
    TitleTooLarge { index: usize },
    TooManyTags { index: usize },
    EmptyTag { index: usize },
}

/// Validate a whole batch before downstream work. Never silently drop a record.
pub fn validate_records(records: &[IntelligenceRecord]) -> Result<(), ValidationError> {
    if records.len() > MAX_CORRELATION_INPUTS {
        return Err(ValidationError::TooManyRecords);
    }
    let mut ids = std::collections::HashSet::with_capacity(records.len());
    for (index, record) in records.iter().enumerate() {
        if record.id.trim().is_empty() { return Err(ValidationError::EmptyId { index }); }
        if !ids.insert(record.id.as_str()) { return Err(ValidationError::DuplicateId { index }); }
        if record.source_id.trim().is_empty() { return Err(ValidationError::EmptySourceId { index }); }
        if record.title.trim().is_empty() { return Err(ValidationError::EmptyTitle { index }); }
        if record.title.len() > MAX_TITLE_BYTES { return Err(ValidationError::TitleTooLarge { index }); }
        if record.tags.len() > MAX_TAGS { return Err(ValidationError::TooManyTags { index }); }
        if record.tags.iter().any(|tag| tag.trim().is_empty()) {
            return Err(ValidationError::EmptyTag { index });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record(id: &str) -> IntelligenceRecord {
        IntelligenceRecord { id: id.into(), source_id: "public-source".into(),
            title: "Unverified public reporting lead".into(), tags: vec!["ransomware".into()] }
    }

    #[test]
    fn accepts_valid_batch_and_preserves_source() {
        let records = vec![record("a"), record("b")];
        assert_eq!(validate_records(&records), Ok(()));
        assert_eq!(records[0].source_id, "public-source");
    }

    #[test]
    fn rejects_duplicate_ids_and_empty_provenance() {
        assert_eq!(validate_records(&[record("same"), record("same")]),
            Err(ValidationError::DuplicateId { index: 1 }));
        let mut invalid = record("a"); invalid.source_id = " ".into();
        assert_eq!(validate_records(&[invalid]), Err(ValidationError::EmptySourceId { index: 0 }));
    }

    #[test]
    fn rejects_oversized_batch_without_truncation() {
        let records = (0..=MAX_CORRELATION_INPUTS).map(|n| record(&format!("id-{n}"))).collect::<Vec<_>>();
        assert_eq!(validate_records(&records), Err(ValidationError::TooManyRecords));
    }

    #[test]
    fn rejects_oversized_titles_and_empty_tags() {
        let mut large = record("large"); large.title = "x".repeat(MAX_TITLE_BYTES + 1);
        assert_eq!(validate_records(&[large]), Err(ValidationError::TitleTooLarge { index: 0 }));
        let mut empty = record("empty"); empty.tags.push(" ".into());
        assert_eq!(validate_records(&[empty]), Err(ValidationError::EmptyTag { index: 0 }));
    }
}
