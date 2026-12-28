package worker

import (
	"testing"
	"time"
)

func validJob() JobContext {
	return JobContext{RequestID:"req-1", WorkspaceID:"ws-1", InvestigationID:"inv-1",
		Timeout:5*time.Second, PayloadBytes:1024}
}

func TestValidateAcceptsBoundedScopedJob(t *testing.T) {
	if err := validJob().Validate(); err != nil { t.Fatalf("valid job rejected: %v", err) }
}

func TestValidateRequiresScopedIdentifiers(t *testing.T) {
	cases := []struct{name string; edit func(*JobContext)}{
		{"request", func(j *JobContext){j.RequestID=" "}},
		{"workspace", func(j *JobContext){j.WorkspaceID=""}},
		{"investigation", func(j *JobContext){j.InvestigationID=""}},
	}
	for _, tc := range cases { t.Run(tc.name, func(t *testing.T) {
		job:=validJob(); tc.edit(&job); if job.Validate()==nil {t.Fatal("expected validation error")}
	}) }
}

func TestValidateRejectsUnboundedTimeoutAndPayload(t *testing.T) {
	for _, timeout := range []time.Duration{0, MaxJobTimeout+time.Nanosecond} {
		job:=validJob(); job.Timeout=timeout; if job.Validate()==nil {t.Fatalf("accepted timeout %s",timeout)}
	}
	for _, size := range []int{-1, MaxPayloadBytes+1} {
		job:=validJob(); job.PayloadBytes=size; if job.Validate()==nil {t.Fatalf("accepted size %d",size)}
	}
}
