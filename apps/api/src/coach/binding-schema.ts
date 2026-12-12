const uuid = { type: "string", format: "uuid" } as const;

export const bindingSchema = {
  type: "object",
  required: ["coachUserId", "bindingVersion"],
  maxProperties: 2,
  additionalProperties: false,
  properties: { coachUserId: uuid, bindingVersion: uuid },
} as const;
