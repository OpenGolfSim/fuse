/** A display that can change measurement units while it is on screen. */
export interface UnitsAware {
  /** Switches units in place and repaints what is showing. */
  setUnits(units: OpenGolfSim.MeasurementUnits): void;
}

export class UnitConversions {
  static yardsToMeters(yards: number) {
    return yards * 0.9144;
  }
  static metersToYards(meters: number) {
    return meters * 1.09361;
  }
  static metersToFeet(meters: number) {
    return meters * 3.28084;
  }
  static feetToMeters(feet: number) {
    return feet * 0.3048;
  }
  static milesPerHourToMetersPerSecond(mph: number) {
    return mph * 0.44704;
  }
  static metersPerSecondToMilesPerHour(metersPerSecond: number) {
    return metersPerSecond * 2.23694;
  }
}
