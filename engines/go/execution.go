package worker

import (
	"context"
	"errors"
	"fmt"
	"time"
)

var (
	ErrPayloadSizeMismatch = errors.New("declared payload size does not match payload")
	ErrHandlerRequired = errors.New("worker handler is required")
)

// Handler processes one payload. Implementations must observe ctx cancellation;
// the worker cannot forcibly stop a handler that ignores its context.
type Handler func(context.Context, []byte) ([]byte, error)

// Execute validates scope and resource bounds before invoking a handler.
// The caller remains responsible for authenticating the workspace and
// investigation before constructing JobContext.
func Execute(parent context.Context, job JobContext, payload []byte, handler Handler) ([]byte, error) {
	if parent == nil {
		return nil, errors.New("parent context is required")
	}
	if err := job.Validate(); err != nil {
		return nil, fmt.Errorf("invalid worker job: %w", err)
	}
	if handler == nil {
		return nil, ErrHandlerRequired
	}
	if job.PayloadBytes != len(payload) {
		return nil, ErrPayloadSizeMismatch
	}
	if err := parent.Err(); err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(parent, job.Timeout)
	defer cancel()

	result, err := handler(ctx, append([]byte(nil), payload...))
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return append([]byte(nil), result...), nil
}

// RemainingBudget reports the smaller of the job timeout and the caller's
// remaining deadline. It is useful for downstream network/database timeouts.
func RemainingBudget(ctx context.Context, job JobContext) (time.Duration, error) {
	if err := job.Validate(); err != nil {
		return 0, err
	}
	if ctx == nil {
		return 0, errors.New("context is required")
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	budget := job.Timeout
	if deadline, ok := ctx.Deadline(); ok {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return 0, context.DeadlineExceeded
		}
		if remaining < budget {
			budget = remaining
		}
	}
	return budget, nil
}
