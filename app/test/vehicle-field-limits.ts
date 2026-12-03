import { screen } from "@testing-library/react";
import { expect } from "vitest";
import { vehicleFields } from "@/domain/listing/vehicle-details";

/**
 * Checks that the rendered form has every seller-entered vehicle field, in
 * descriptor order, with the descriptor's label and limits.
 */
export function expectDescribedVehicleFields() {
  const controls = vehicleFields.map((field) => {
    const control = screen.getByLabelText(field.label, { exact: true });
    if (field.input === "number") {
      expect(control.getAttribute("type"), field.id).toBe("number");
      expect(control.getAttribute("min"), field.id).toBe(String(field.min));
      expect(control.getAttribute("max"), field.id).toBe(String(field.max));
    } else if (field.input === "select") {
      expect(control.tagName, field.id).toBe("SELECT");
      const options = [...(control as HTMLSelectElement).options].filter(({ value }) => value).map(({ value }) => value);
      expect(options, field.id).toEqual(field.options);
    } else {
      expect(control.tagName, field.id).toBe(field.input === "textarea" ? "TEXTAREA" : "INPUT");
      expect(control.getAttribute("maxlength"), field.id).toBe(String(field.maxLength));
    }
    return control;
  });
  const order = [...document.querySelectorAll("input, select, textarea")].filter((control) => controls.includes(control as HTMLElement));
  expect(order).toEqual(controls);
}
