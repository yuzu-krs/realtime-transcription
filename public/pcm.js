class Microphone extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new ArrayBuffer(3200)
    this.samples = new DataView(this.buffer)
    this.offset = 0
    this.done = false
    this.port.onmessage = () => {
      this.done = true
      if (this.offset) this.port.postMessage(this.buffer.slice(0, this.offset))
      this.port.postMessage(null)
    }
  }

  process(inputs) {
    if (this.done) return false
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (const sample of channel) {
      const value = Math.min(1, Math.max(-1, sample))
      this.samples.setInt16(this.offset, value * (value < 0 ? 32768 : 32767), true)
      this.offset += 2
      if (this.offset === this.buffer.byteLength) {
        this.port.postMessage(this.buffer)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('microphone', Microphone)
