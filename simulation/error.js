export class SimulationError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.name = "SimulationError";
    this.code = code;
    Object.assign(this, details);
  }
}
