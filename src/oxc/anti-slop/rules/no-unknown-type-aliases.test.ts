import { RuleTester } from "oxlint/plugins-dev";

import { noUnknownTypeAliasesRule } from "./no-unknown-type-aliases.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const error = { messageId: "unknownAlias" };
const message =
	"Type alias `Alias` hides `unknown`. Keep `unknown` explicit at the parsing boundary; otherwise use the parsed owner type.";

tester.run("anti-slop/no-unknown-type-aliases", noUnknownTypeAliasesRule, {
	valid: [
		"type User = { readonly id: string };",
		"type Alias = string; type UserId = Alias;",
		"type Payload = string | number;",
		"type Box<T> = { readonly value: T }; type Payload = Box<unknown>;",
	],
	invalid: [
		{
			name: "the message names only the boundary the rule accepts, caught by a message that offers a `cause` exception the rule lacks",
			code: "type Alias = unknown;",
			errors: [{ message }],
		},
		{ code: "type Current = unknown;", errors: [error] },
		{ code: "type UnknownValue = unknown; type Alias = UnknownValue;", errors: [error, error] },
		{ code: "type Payload = string | unknown;", errors: [error] },
		{
			code: "type Payload = string | unknown; type NestedPayload = number | Payload;",
			errors: [error, error],
		},
		{
			code: "type Identity<T> = T; type Payload = Identity<unknown>;",
			errors: [error],
		},
		{
			code: "type Identity<T> = T; type Wrapped<T> = Identity<T>; type Payload = Wrapped<unknown>;",
			errors: [error],
		},
		{
			code: "function outer() { type Payload = unknown; }",
			errors: [error],
		},
	],
});
