use casefile_core::{validate_records, IntelligenceRecord, ValidationError};

const FIXTURES: &str = include_str!("../../fixtures/record-validation.tsv");

#[test]
fn rust_matches_shared_javascript_validation_fixtures() {
    let mut batches: Vec<(String, Vec<IntelligenceRecord>, String)> = Vec::new();
    for line in FIXTURES.lines().skip(1) {
        let fields: Vec<&str> = line.split('\t').collect();
        assert_eq!(fields.len(), 6, "malformed shared fixture: {line}");
        let batch = fields[0];
        let tags = if fields[4].is_empty() { Vec::new() } else {
            fields[4].split(',').map(str::to_owned).collect()
        };
        let record = IntelligenceRecord {
            id: fields[1].to_owned(),
            source_id: fields[2].to_owned(),
            title: fields[3].to_owned(),
            tags,
        };
        if let Some((_, records, _)) = batches.iter_mut().find(|(name, _, _)| name == batch) {
            records.push(record);
        } else {
            batches.push((batch.to_owned(), vec![record], fields[5].to_owned()));
        }
    }

    for (name, records, expected) in batches {
        let actual = match validate_records(&records) {
            Ok(()) => "valid",
            Err(ValidationError::TooManyRecords) => "too_many_records",
            Err(ValidationError::EmptyId { .. }) => "empty_id",
            Err(ValidationError::DuplicateId { .. }) => "duplicate_id",
            Err(ValidationError::EmptySourceId { .. }) => "empty_source_id",
            Err(ValidationError::EmptyTitle { .. }) => "empty_title",
            Err(ValidationError::TitleTooLarge { .. }) => "title_too_large",
            Err(ValidationError::TooManyTags { .. }) => "too_many_tags",
            Err(ValidationError::EmptyTag { .. }) => "empty_tag",
        };
        assert_eq!(actual, expected, "shared fixture mismatch: {name}");
    }
}
