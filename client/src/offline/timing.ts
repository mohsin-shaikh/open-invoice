// Vite loads more than the default 250 resource timings; later modules must still be cached.
performance.setResourceTimingBufferSize?.(2000)
