// Package worker defines the untrusted-input boundary for future CASEFILE workers.
package worker

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	MaxJobTimeout = 2 * time.Minute
	MinJobTimeout = 100 * time.Millisecond
	MaxPayloadBytes = 2 << 20
)

type JobContext struct {
	RequestID string
	WorkspaceID string
	InvestigationID string
	Timeout time.Duration
	PayloadBytes int
}

// Validate rejects incomplete or unbounded jobs before resource allocation.
// Authentication and authorization remain the responsibility of the server.
func (job JobContext) Validate() error {
	if strings.TrimSpace(job.RequestID) == "" { return errors.New("request ID is required") }
	if strings.TrimSpace(job.WorkspaceID) == "" { return errors.New("workspace ID is required") }
	if strings.TrimSpace(job.InvestigationID) == "" { return errors.New("investigation ID is required") }
	if job.Timeout < MinJobTimeout || job.Timeout > MaxJobTimeout {
		return fmt.Errorf("timeout must be between %s and %s", MinJobTimeout, MaxJobTimeout)
	}
	if job.PayloadBytes < 0 || job.PayloadBytes > MaxPayloadBytes {
		return fmt.Errorf("payload size must be between 0 and %d bytes", MaxPayloadBytes)
	}
	return nil
}
