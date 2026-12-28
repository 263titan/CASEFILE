package worker

import (
	"context"
	"errors"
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

func TestExecuteCopiesPayloadAndResult(t *testing.T) {
	payload := []byte("lead")
	job := validJob()
	job.PayloadBytes = len(payload)
	result, err := Execute(context.Background(), job, payload, func(ctx context.Context, got []byte) ([]byte, error) {
		got[0] = 'L'
		return got, nil
	})
	if err != nil { t.Fatalf("execute failed: %v", err) }
	if string(result) != "Lead" { t.Fatalf("unexpected result %q", result) }
	if string(payload) != "lead" { t.Fatalf("handler mutated caller payload: %q", payload) }
	result[0] = 'x'
	if string(payload) != "lead" { t.Fatal("result aliases caller payload") }
}

func TestExecuteRejectsPayloadMismatchAndMissingHandler(t *testing.T) {
	job := validJob()
	job.PayloadBytes = 2
	if _, err := Execute(context.Background(), job, []byte("one"), func(context.Context, []byte) ([]byte, error) { return nil, nil }); !errors.Is(err, ErrPayloadSizeMismatch) {
		t.Fatalf("expected payload mismatch, got %v", err)
	}
	job.PayloadBytes = 0
	if _, err := Execute(context.Background(), job, nil, nil); !errors.Is(err, ErrHandlerRequired) {
		t.Fatalf("expected missing handler, got %v", err)
	}
}

func TestExecutePropagatesCancellation(t *testing.T) {
	job := validJob()
	job.PayloadBytes = 0
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Execute(ctx, job, nil, func(context.Context, []byte) ([]byte, error) {
		t.Fatal("handler must not run for canceled job")
		return nil, nil
	}); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestExecuteEnforcesCooperativeDeadline(t *testing.T) {
	job := validJob()
	job.PayloadBytes = 0
	job.Timeout = 100 * time.Millisecond
	_, err := Execute(context.Background(), job, nil, func(ctx context.Context, _ []byte) ([]byte, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
}

func TestRemainingBudgetUsesEarlierDeadline(t *testing.T) {
	job := validJob()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	budget, err := RemainingBudget(ctx, job)
	if err != nil { t.Fatalf("remaining budget failed: %v", err) }
	if budget <= 0 || budget > 100*time.Millisecond { t.Fatalf("unexpected budget %s", budget) }
}
