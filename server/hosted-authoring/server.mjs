import { parser } from "@lezer/markdown";
import { z } from "zod";
import { ContractValidationError, RESERVED_PERSISTED_KEYS, componentPackManifestSchema, validateFieldValue } from "@zudo-composer/component-contract";
// src/shared/admin-page-access.ts
/** The local transport and hosted membership guard run before this common authorization step. */
async function adminPageResponse(pages, service, request, data, memberId) {
	const denied = {
		status: 403,
		body: { error: "Access denied" }
	};
	if (!service || !data || typeof data !== "object") return denied;
	const { pageId, operation, input, actorId, projectId } = data;
	const page = pages.find((item) => item.id === pageId);
	if (!page || operation !== null && (typeof operation !== "string" || !/^[a-z][a-z0-9.-]{0,63}$/.test(operation))) return denied;
	try {
		const access = await service.authorize(request, pageId, operation);
		if (!access || !access.actorId || !access.projectId || !Array.isArray(access.grants) || memberId !== void 0 && memberId !== access.actorId || !page.permissions.every((grant) => access.grants.includes(grant))) return denied;
		if (operation === null) {
			const { actorId, projectId, grants, locale } = access;
			return {
				status: 200,
				body: {
					actorId,
					projectId,
					grants,
					locale
				}
			};
		}
		if (access.actorId !== actorId || access.projectId !== projectId || !access.execute) return denied;
		return {
			status: 200,
			body: { value: await access.execute(input) }
		};
	} catch {
		return {
			status: 503,
			body: { error: "Page operation failed" }
		};
	}
}
// src/shared/admin-pages.ts
/** Only reviewed host configuration supplies these values. No record or URL selects an import. */
var ADMIN_PAGE_ICONS = [
	"files",
	"folder",
	"layers",
	"list",
	"network",
	"image",
	"file-text",
	"house"
];
function insidePage(pathname, prefix) {
	return pathname === prefix || pathname.startsWith(prefix + "/");
}
var builtins = [
	"sitemapper",
	"content",
	"assets",
	"composer",
	"mapping"
];
var reserved = /* @__PURE__ */ new Set([
	...builtins,
	"site",
	"website-preview",
	"uploaded-assets",
	"api",
	"src",
	"node_modules"
]);
var slug = /^[a-z][a-z0-9-]{0,63}$/;
var publicModule = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._~-]*)*$/;
function invalid$1(reason) {
	throw new Error("zudo-composer config: adminPages " + reason);
}
/** Allow a final slash only. Reject alternate encodings, dot segments and URL syntax outright. */
function parseAdminPages(input) {
	if (input === void 0) return [];
	if (!Array.isArray(input)) invalid$1("must be an array.");
	const pages = [];
	for (const item of input) {
		if (!item || typeof item !== "object" || Array.isArray(item)) invalid$1("requires page objects.");
		const { id, label, icon, prefix: raw, module, permissions } = item;
		if (typeof id !== "string" || !slug.test(id) || builtins.includes(id) || pages.some((page) => page.id === id)) invalid$1("requires unique, non-reserved ids.");
		if (typeof label !== "string" || !label.trim() || label.length > 80 || !ADMIN_PAGE_ICONS.includes(icon)) invalid$1("requires a label and supported icon for " + id);
		if (typeof raw !== "string" || !raw.startsWith("/")) invalid$1("requires an absolute prefix for " + id);
		const prefix = raw.replace(/\/$/, "");
		const parts = prefix.slice(1).split("/");
		if (!parts.every((part) => slug.test(part)) || reserved.has(parts[0]) || pages.some((page) => insidePage(prefix, page.prefix) || insidePage(page.prefix, prefix))) invalid$1("has a reserved, invalid or overlapping prefix for " + id);
		if (typeof module !== "string" || !publicModule.test(module) || module.split("/").includes("src")) invalid$1("requires a public module for " + id);
		if (!Array.isArray(permissions) || !permissions.length || ![...permissions].every((value) => typeof value === "string" && /^[a-z][a-z0-9._:-]{0,127}$/.test(value))) invalid$1("requires named permissions for " + id);
		pages.push({
			id,
			label: label.trim(),
			icon,
			prefix,
			module,
			permissions: [...permissions]
		});
	}
	return pages;
}
// src/content/model/types.ts
var CONTENT_FIELD_KINDS = [
	"text",
	"long-text",
	"markdown",
	"number",
	"boolean",
	"date",
	"slug",
	"color",
	"url",
	"choice",
	"reference",
	"reference-list",
	"object",
	"list",
	"asset-use"
];
// src/shared/json.ts
/**
* Recursively decides whether a value is JSON-safe: only strings, finite
* numbers, booleans, null, arrays, and plain objects — never functions,
* `undefined`, symbols, bigints, class instances, or circular references.
* `ancestors` tracks the CURRENT path only (backtracked after each branch) so
* a shared reference in a DAG is not mistaken for a cycle.
*/
function isJsonSafe(value, ancestors = /* @__PURE__ */ new Set()) {
	if (value === null) return true;
	const t = typeof value;
	if (t === "string" || t === "boolean") return true;
	if (t === "number") return Number.isFinite(value);
	if (t !== "object") return false;
	const obj = value;
	const proto = Object.getPrototypeOf(obj);
	if (!Array.isArray(obj) && proto !== Object.prototype && proto !== null) return false;
	if (ancestors.has(obj)) return false;
	ancestors.add(obj);
	let ok;
	if (Array.isArray(obj)) {
		ok = Reflect.ownKeys(obj).length === obj.length + 1;
		for (let index = 0; ok && index < obj.length; index += 1) ok = Object.hasOwn(obj, index) && isJsonSafe(obj[index], ancestors);
	} else {
		const record = obj;
		ok = Reflect.ownKeys(record).length === Object.keys(record).length && Object.values(record).every((child) => isJsonSafe(child, ancestors));
	}
	ancestors.delete(obj);
	return ok;
}
/** Narrowing guard: is `value` a plain (non-array) JSON object? */
function isPlainObject(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}
/**
* Structural deep clone of a JSON-safe value. Rejects anything that would not
* round-trip exactly, then uses JSON to produce a fresh, unshared tree.
*/
function cloneJson(value) {
	if (!isJsonSafe(value)) throw new TypeError("Cannot clone a value that does not round-trip through JSON exactly.");
	return JSON.parse(JSON.stringify(value));
}
/**
* Deep copy of data that is already known to be plain JSON. It checks nothing,
* and is several times faster than `structuredClone`.
*/
function copyJson(value) {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map(copyJson);
	const copy = {};
	for (const [key, child] of Object.entries(value)) if (key === "__proto__") Object.defineProperty(copy, key, {
		value: copyJson(child),
		enumerable: true,
		configurable: true,
		writable: true
	});
	else copy[key] = copyJson(child);
	return copy;
}
// src/shared/id-factory.ts
/** Lower-cases a hint into an id-safe fragment (letters, digits, dashes). */
function slugHint(hint) {
	if (!hint) return "node";
	return hint.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "node";
}
/**
* A collision-resistant factory for production runtime use. Prefers
* `crypto.randomUUID` when present, falling back to a timestamp+counter id in
* environments without it.
*/
function createUuidIdFactory() {
	let counter = 0;
	return (hint) => {
		counter += 1;
		const cryptoObj = globalThis.crypto;
		const unique = cryptoObj?.randomUUID ? cryptoObj.randomUUID() : `${Date.now().toString(36)}-${counter.toString(36)}`;
		return hint ? `${slugHint(hint)}-${unique}` : unique;
	};
}
// src/shared/record-identity.ts
/**
* Lower-case, case-stable ids safe to embed in owned filenames and URL paths.
* Dots, separators, percent escapes, whitespace, and leading/trailing
* punctuation are deliberately excluded. IDs are capped to keep filenames
* portable across providers.
*/
var RECORD_ID_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,126}[a-z0-9])?$/;
function isSafeRecordId(value) {
	return typeof value === "string" && RECORD_ID_PATTERN.test(value);
}
// src/content/model/validate.ts
var MODEL_RECORD_KEYS = [
	"id",
	"createdAt",
	"updatedAt",
	"document"
];
var MODEL_DOCUMENT_KEYS = [
	"schemaVersion",
	"id",
	"name",
	"description",
	"kind",
	"fields"
];
var FIELD_KEYS = [
	"id",
	"key",
	"label",
	"required",
	"kind"
];
var ENTRY_KEYS = [
	"schemaVersion",
	"id",
	"modelId",
	"createdAt",
	"updatedAt",
	"values",
	"lifecycle",
	"generation"
];
var FIELD_KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,63}$/;
function fail$3(code, message, path, foundSchemaVersion) {
	return {
		ok: false,
		issue: {
			code,
			message,
			...path ? { path } : {},
			...foundSchemaVersion === void 0 ? {} : { foundSchemaVersion }
		}
	};
}
function exactKeys$1(value, keys) {
	return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function isCanonicalContentTimestamp(value) {
	if (typeof value !== "string") return false;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
function isContentFieldKey(value) {
	return typeof value === "string" && FIELD_KEY_PATTERN.test(value);
}
function validateEnvelopeTimestamps(value) {
	if (!isCanonicalContentTimestamp(value.createdAt) || !isCanonicalContentTimestamp(value.updatedAt)) return fail$3("invalid-timestamp", "createdAt and updatedAt must be canonical ISO timestamps.");
	if (value.updatedAt < value.createdAt) return fail$3("invalid-timestamp-order", "updatedAt cannot precede createdAt.");
}
function validateField(value, index, depth = 0) {
	const path = `document.fields[${index}]`;
	if (!isPlainObject(value) || !validateSchema(value, FIELD_KEYS.filter((key) => key !== "kind"), depth)) return fail$3("invalid-field", "Field must contain exactly its canonical schema fields (maximum nesting 16).", path);
	if (!isSafeRecordId(value.id)) return fail$3("unsafe-id", "Field id must be a safe record id.", `${path}.id`);
	if (!isContentFieldKey(value.key)) return fail$3("invalid-field", "Field key must be lower-camel and 1-64 characters.", `${path}.key`);
	if (typeof value.label !== "string" || value.label.trim().length === 0) return fail$3("invalid-field", "Field label must be non-empty.", `${path}.label`);
	if (typeof value.required !== "boolean") return fail$3("invalid-field", "Field required must be boolean.", `${path}.required`);
	if (typeof value.kind !== "string" || !CONTENT_FIELD_KINDS.includes(value.kind)) return fail$3("invalid-field", "Field kind is unsupported.", `${path}.kind`);
	return {
		ok: true,
		value
	};
}
function validateContentModelRecord(value) {
	if (!isPlainObject(value) || !exactKeys$1(value, MODEL_RECORD_KEYS)) return fail$3("invalid-record", "Content model record must contain exactly its canonical envelope fields.");
	if (!isJsonSafe(value)) return fail$3("not-json-safe", "Content model record must be JSON-safe.");
	if (!isSafeRecordId(value.id)) return fail$3("unsafe-id", "Content model id must be a safe record id.", "id");
	const timestampFailure = validateEnvelopeTimestamps(value);
	if (timestampFailure) return timestampFailure;
	if (!isPlainObject(value.document) || !exactKeys$1(value.document, [...MODEL_DOCUMENT_KEYS, ...Object.hasOwn(value.document, "presentation") ? ["presentation"] : []])) return fail$3("malformed-document", "Content model document must contain exactly its canonical fields.");
	const document = value.document;
	if (typeof document.schemaVersion === "number" && document.schemaVersion > 1) return fail$3("future-schema", "Content model uses a newer schema version.", "document.schemaVersion", document.schemaVersion);
	if (document.schemaVersion !== 1) return fail$3("malformed-document", "Content model schema version is invalid.");
	if (!isSafeRecordId(document.id) || document.id !== value.id) return fail$3("id-mismatch", "Record id must match its safe document id.");
	if (typeof document.name !== "string" || document.name.trim().length === 0) return fail$3("malformed-document", "Content model name must be non-empty.", "document.name");
	if (typeof document.description !== "string") return fail$3("malformed-document", "Content model description must be a string.", "document.description");
	if (document.kind !== "collection" && document.kind !== "single") return fail$3("malformed-document", "Content model kind is invalid.", "document.kind");
	if (!Array.isArray(document.fields)) return fail$3("malformed-document", "Content model fields must be an array.", "document.fields");
	const ids = /* @__PURE__ */ new Set();
	const keys = /* @__PURE__ */ new Set();
	for (let index = 0; index < document.fields.length; index += 1) {
		const field = validateField(document.fields[index], index);
		if (!field.ok) return field;
		if (ids.has(field.value.id)) return fail$3("duplicate-field-id", `Duplicate field id "${field.value.id}".`);
		if (keys.has(field.value.key)) return fail$3("duplicate-field-key", `Duplicate field key "${field.value.key}".`);
		ids.add(field.value.id);
		keys.add(field.value.key);
	}
	if (document.presentation !== void 0 && !validatePresentation(document.presentation, ids)) return fail$3("malformed-document", "Presentation must use unique ids and existing field ids.", "document.presentation");
	return {
		ok: true,
		value
	};
}
function validateContentEntryRecord(value) {
	if (!isPlainObject(value) || !exactKeys$1(value, ENTRY_KEYS)) return fail$3("invalid-record", "Content Entry must contain exactly its canonical fields.");
	if (!isJsonSafe(value)) return fail$3("not-json-safe", "Content Entry must be JSON-safe.");
	if (typeof value.schemaVersion === "number" && value.schemaVersion > 1) return fail$3("future-schema", "Content Entry uses a newer schema version.", "schemaVersion", value.schemaVersion);
	if (value.schemaVersion !== 1) return fail$3("invalid-record", "Content Entry schema version is invalid.");
	if (!isSafeRecordId(value.id) || !isSafeRecordId(value.modelId)) return fail$3("unsafe-id", "Entry id and modelId must be safe record ids.");
	if (value.lifecycle !== "draft" && value.lifecycle !== "published") return fail$3("invalid-record", "Entry lifecycle must be draft or published.");
	if (!Number.isSafeInteger(value.generation) || value.generation < 0) return fail$3("invalid-record", "Entry generation must be a nonnegative safe integer.");
	const timestampFailure = validateEnvelopeTimestamps(value);
	if (timestampFailure) return timestampFailure;
	if (!isPlainObject(value.values)) return fail$3("invalid-value", "Entry values must be a plain object.", "values");
	for (const fieldId of Object.keys(value.values)) if (!isSafeRecordId(fieldId)) return fail$3("unsafe-id", "Entry value keys must be safe field ids.", `values.${fieldId}`);
	return {
		ok: true,
		value
	};
}
function isValueValidForField(field, value) {
	switch (field.kind) {
		case "number": return typeof value === "number" && Number.isFinite(value);
		case "boolean": return typeof value === "boolean";
		case "date": return typeof value === "string" && (value === "" || isCanonicalContentDate(value));
		case "url": return typeof value === "string" && (value === "" || isContentUrl(value));
		case "choice": return typeof value === "string" && (value === "" || field.options.some((option) => option.value === value));
		case "reference": return isEntryRef(value) && value.providerId === field.target.providerId && value.modelId === field.target.recordId;
		case "reference-list": return Array.isArray(value) && value.every((item) => isValueValidForField({
			kind: "reference",
			target: field.target
		}, item)) && new Set(value.map((item) => JSON.stringify([
			item.providerId,
			item.modelId,
			item.recordId
		]))).size === value.length;
		case "object": return isPlainObject(value) && Object.entries(value).every(([id, item]) => {
			const child = field.fields.find((candidate) => candidate.id === id);
			return !!child && isValueValidForField(child, item);
		});
		case "list": return Array.isArray(value) && value.every((item) => isValueValidForField(field.item, item));
		case "asset-use": return isContentAssetUse(value) && value.kind === field.use;
		default: return typeof value === "string";
	}
}
function isCanonicalContentDate(value) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = /* @__PURE__ */ new Date(`${value}T00:00:00.000Z`);
	return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
/** Authoring URLs may be same-site paths or explicit http(s)/mailto/tel URLs. */
function isContentUrl(value) {
	if (/[\s\\]/.test(value) || Array.from(value).some((character) => character.charCodeAt(0) < 32)) return false;
	if (/^\/(?!\/)/.test(value) || /^#[^\s]*$/.test(value)) return true;
	try {
		const url = new URL(value);
		return [
			"http:",
			"https:",
			"mailto:",
			"tel:"
		].includes(url.protocol);
	} catch {
		return false;
	}
}
function isRef$1(value) {
	return isPlainObject(value) && exactKeys$1(value, ["providerId", "recordId"]) && typeof value.providerId === "string" && value.providerId.trim().length > 0 && isSafeRecordId(value.recordId);
}
function isEntryRef(value) {
	return isPlainObject(value) && exactKeys$1(value, [
		"providerId",
		"modelId",
		"recordId"
	]) && typeof value.providerId === "string" && value.providerId.trim().length > 0 && isSafeRecordId(value.recordId) && isSafeRecordId(value.modelId);
}
function isContentAssetUse(value) {
	if (!isPlainObject(value) || !isPlainObject(value.asset) || !(exactKeys$1(value.asset, ["providerId", "assetId"]) || exactKeys$1(value.asset, [
		"providerId",
		"assetId",
		"versionId"
	]) && typeof value.asset.versionId === "string" && /^[a-f0-9]{64}$/.test(value.asset.versionId)) || !isSafeRecordId(value.asset.providerId) || !isSafeRecordId(value.asset.assetId)) return false;
	switch (value.kind) {
		case "image": return exactKeys$1(value, [
			"kind",
			"asset",
			"alt",
			"decorative",
			"caption"
		]) && typeof value.alt === "string" && typeof value.decorative === "boolean" && typeof value.caption === "string" && (!value.decorative || value.alt === "");
		case "download": return exactKeys$1(value, [
			"kind",
			"asset",
			"label",
			"showSize",
			"showType"
		]) && typeof value.label === "string" && typeof value.showSize === "boolean" && typeof value.showType === "boolean";
		case "link": return exactKeys$1(value, [
			"kind",
			"asset",
			"label"
		]) && typeof value.label === "string";
		case "card": return exactKeys$1(value, [
			"kind",
			"asset",
			"title",
			"description"
		]) && typeof value.title === "string" && typeof value.description === "string";
		default: return false;
	}
}
function validateSchema(value, extra = [], depth = 0) {
	if (depth > 16) return false;
	const keys = [...extra, "kind"];
	switch (value.kind) {
		case "choice": return exactKeys$1(value, [...keys, "options"]) && Array.isArray(value.options) && value.options.length > 0 && value.options.every((option) => isPlainObject(option) && exactKeys$1(option, ["value", "label"]) && typeof option.value === "string" && option.value.trim().length > 0 && typeof option.label === "string" && option.label.trim().length > 0) && new Set(value.options.map((option) => option.value)).size === value.options.length;
		case "reference": return exactKeys$1(value, [...keys, "target"]) && isRef$1(value.target);
		case "reference-list": return exactKeys$1(value, [
			...keys,
			"target",
			"ordered"
		]) && isRef$1(value.target) && typeof value.ordered === "boolean";
		case "object": return exactKeys$1(value, [...keys, "fields"]) && Array.isArray(value.fields) && value.fields.every((field, index) => validateField(field, index, depth + 1).ok) && new Set(value.fields.map((field) => field.id)).size === value.fields.length && new Set(value.fields.map((field) => field.key)).size === value.fields.length;
		case "list": return exactKeys$1(value, [...keys, "item"]) && isPlainObject(value.item) && validateSchema(value.item, [], depth + 1);
		case "asset-use": return exactKeys$1(value, [...keys, "use"]) && [
			"image",
			"link",
			"card",
			"download"
		].includes(value.use);
		default: return exactKeys$1(value, keys) && typeof value.kind === "string" && CONTENT_FIELD_KINDS.includes(value.kind);
	}
}
function validatePresentation(value, fields) {
	if (!isPlainObject(value) || !exactKeys$1(value, [
		"groups",
		"views",
		"inverses"
	])) return false;
	for (const key of ["groups", "views"]) {
		const items = value[key];
		if (!Array.isArray(items) || !items.every((item) => isPlainObject(item) && exactKeys$1(item, [
			"id",
			"label",
			"fieldIds"
		]) && isSafeRecordId(item.id) && typeof item.label === "string" && item.label.trim() && Array.isArray(item.fieldIds) && item.fieldIds.every((id) => fields.has(id)) && new Set(item.fieldIds).size === item.fieldIds.length) || new Set(items.map((item) => item.id)).size !== items.length) return false;
	}
	return Array.isArray(value.inverses) && value.inverses.every((item) => isPlainObject(item) && exactKeys$1(item, [
		"id",
		"label",
		"source",
		"fieldId"
	]) && isSafeRecordId(item.id) && typeof item.label === "string" && item.label.trim() && isRef$1(item.source) && isSafeRecordId(item.fieldId)) && new Set(value.inverses.map((item) => item.id)).size === value.inverses.length;
}
// src/content/model/codec.ts
function outcome(raw, validation) {
	if (validation.ok) return {
		status: "loaded",
		record: validation.value
	};
	if (validation.issue.code === "future-schema") return {
		status: "future-schema",
		foundSchemaVersion: validation.issue.foundSchemaVersion,
		raw
	};
	return {
		status: "invalid",
		issue: validation.issue,
		raw
	};
}
function loadContentModelRecord(raw) {
	return outcome(raw, validateContentModelRecord(raw));
}
function loadContentEntryRecord(raw) {
	return outcome(raw, validateContentEntryRecord(raw));
}
// src/content/model/values.ts
/** Visits structured containers and every populated nested value, in stored order. */
function traverseContentValues(model, entry) {
	const result = [];
	function visit(schema, value, field, path) {
		if (value === void 0) return;
		result.push({
			schema,
			value,
			field,
			path
		});
		if (schema.kind === "object" && value !== null && typeof value === "object" && !Array.isArray(value)) for (const child of schema.fields) visit(child, value[child.id], child, [...path, child.id]);
		if (schema.kind === "list" && Array.isArray(value)) value.forEach((item, index) => visit(schema.item, item, field, [...path, index]));
	}
	for (const field of model.document.fields) visit(field, entry.values[field.id], field, [field.id]);
	return result;
}
function traverseContentSchema(fields) {
	const result = [];
	function visit(schema, field, path) {
		result.push({
			schema,
			field,
			path
		});
		if (schema.kind === "object") for (const child of schema.fields) visit(child, child, [...path, child.id]);
		if (schema.kind === "list") visit(schema.item, field, [...path, "[]"]);
	}
	for (const field of fields) visit(field, field, [field.id]);
	return result;
}
// src/content/library/helpers.ts
var defaultContentIdFactory = createUuidIdFactory();
function summarizeContentModel(record) {
	return {
		id: record.id,
		name: record.document.name,
		kind: record.document.kind,
		fieldCount: record.document.fields.length,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt
	};
}
function compareContentModelsNewestFirst(a, b) {
	return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}
function createContentEntryRecord(modelId, values, options) {
	const id = options.id ?? (options.idFactory ?? defaultContentIdFactory)("content-entry");
	const timestamp = options.timestamp ?? options.now?.() ?? (/* @__PURE__ */ new Date()).toISOString();
	return {
		schemaVersion: 1,
		id,
		modelId,
		createdAt: timestamp,
		updatedAt: timestamp,
		values: structuredClone(values),
		lifecycle: "draft",
		generation: 0
	};
}
function empty(value) {
	return value === void 0 || value === null || typeof value === "string" && value.trim().length === 0 || Array.isArray(value) && value.length === 0;
}
function diagnoseContentEntryCompleteness(model, entry) {
	const diagnostics = [];
	function visit(schema, value, field, path, required) {
		const add = (code, message) => diagnostics.push({
			code,
			modelId: model.id,
			entryId: entry.id,
			fieldId: field.id,
			fieldKey: field.key,
			path,
			message
		});
		if (empty(value)) {
			if (required) add("required-value-missing", `Required field "${field.label}" is empty.`);
			return;
		}
		if (schema.kind === "object" && value && typeof value === "object" && !Array.isArray(value)) for (const child of schema.fields) visit(child, value[child.id], child, [...path, child.id], child.required);
		if (schema.kind === "list" && Array.isArray(value)) value.forEach((item, index) => visit(schema.item, item, field, [...path, index], true));
		if (schema.kind === "asset-use" && value && typeof value === "object") {
			const use = value;
			if (use.kind === "image" && !use.decorative && empty(use.alt) || (use.kind === "link" || use.kind === "download") && empty(use.label) || use.kind === "card" && empty(use.title)) add("semantic-value-incomplete", `Asset use in "${field.label}" needs its per-use accessible text.`);
		}
	}
	for (const field of model.document.fields) visit(field, entry.values[field.id], field, [field.id], field.required);
	return diagnostics;
}
// src/content/library/graph.ts
var contentRefKey = (ref) => JSON.stringify([ref.providerId, ref.recordId]);
var contentEntryRefKey = (ref) => JSON.stringify([
	ref.providerId,
	ref.modelId,
	ref.recordId
]);
/** Every supplied provider snapshot must come from readAll, never a loaded UI page. */
function buildContentGraphIndex(snapshots) {
	const diagnostics = [], relations = [];
	const assetUses = [], modelDependencies = [];
	const fieldDependencies = [];
	const providers = /* @__PURE__ */ new Map();
	const modelsByRef = /* @__PURE__ */ new Map(), entryRefs = /* @__PURE__ */ new Set();
	for (const snapshot of snapshots) {
		if (providers.has(snapshot.providerId)) diagnostics.push({
			code: "invalid-record",
			providerId: snapshot.providerId,
			recordId: "",
			message: "Duplicate provider snapshot."
		});
		providers.set(snapshot.providerId, snapshot);
		for (const model of snapshot.models) modelsByRef.set(contentRefKey({
			providerId: snapshot.providerId,
			recordId: model.id
		}), model);
		for (const entry of snapshot.entries) entryRefs.add(contentEntryRefKey({
			providerId: snapshot.providerId,
			modelId: entry.modelId,
			recordId: entry.id
		}));
	}
	const modelFor = (ref) => modelsByRef.get(contentRefKey(ref));
	for (const snapshot of snapshots) {
		const add = (code, recordId, message, path) => diagnostics.push({
			code,
			recordId,
			providerId: snapshot.providerId,
			message,
			...path ? { path } : {}
		});
		const ids = /* @__PURE__ */ new Set();
		const validModels = /* @__PURE__ */ new Set();
		for (const model of snapshot.models) {
			if (ids.has(model.id) || !validateContentModelRecord(model).ok) {
				add("invalid-record", model.id, "Duplicate or malformed model.");
				continue;
			}
			ids.add(model.id);
			validModels.add(model);
			for (const { schema, field, path } of traverseContentSchema(model.document.fields)) {
				if (schema.kind !== "reference" && schema.kind !== "reference-list") continue;
				modelDependencies.push({
					source: {
						providerId: snapshot.providerId,
						recordId: model.id
					},
					target: schema.target,
					fieldId: field.id,
					path
				});
				if (!modelFor(schema.target)) add(providers.has(schema.target.providerId) ? "missing-model" : "missing-provider", model.id, "Reference schema target cannot be resolved.", path);
			}
			for (const inverse of model.document.presentation?.inverses ?? []) {
				fieldDependencies.push({
					source: {
						providerId: snapshot.providerId,
						recordId: model.id
					},
					target: inverse.source,
					fieldId: inverse.fieldId,
					reason: `Inverse ${inverse.id}`
				});
				if (!providers.has(inverse.source.providerId)) {
					add("missing-provider", model.id, `Inverse ${inverse.id} provider is unavailable.`);
					continue;
				}
				const sourceModel = modelFor(inverse.source);
				const field = sourceModel && validateContentModelRecord(sourceModel).ok ? sourceModel.document.fields.find((field) => field.id === inverse.fieldId) : void 0;
				if (!field || field.kind !== "reference" && field.kind !== "reference-list" || field.target.providerId !== snapshot.providerId || field.target.recordId !== model.id) add("invalid-inverse", model.id, `Inverse ${inverse.id} must name an owning reference field targeting this model.`);
			}
			for (const item of [...model.document.presentation?.groups ?? [], ...model.document.presentation?.views ?? []]) for (const fieldId of item.fieldIds) fieldDependencies.push({
				source: {
					providerId: snapshot.providerId,
					recordId: model.id
				},
				target: {
					providerId: snapshot.providerId,
					recordId: model.id
				},
				fieldId,
				reason: `Presentation ${item.id}`
			});
		}
		const entryIds = /* @__PURE__ */ new Set(), counts = /* @__PURE__ */ new Map();
		for (const entry of snapshot.entries) {
			if (entryIds.has(entry.id) || !validateContentEntryRecord(entry).ok) {
				add("invalid-record", entry.id, "Duplicate or malformed entry.");
				continue;
			}
			entryIds.add(entry.id);
			const model = modelFor({
				providerId: snapshot.providerId,
				recordId: entry.modelId
			});
			if (!model) {
				add("missing-model", entry.id, "Entry model cannot be resolved.");
				continue;
			}
			if (!validModels.has(model)) continue;
			const count = (counts.get(model.id) ?? 0) + 1;
			counts.set(model.id, count);
			if (model.document.kind === "single" && count > 1) add("single-cardinality", entry.id, "Single model permits at most one entry.");
			for (const [id, value] of Object.entries(entry.values)) {
				const field = model.document.fields.find((field) => field.id === id);
				if (!field || !isValueValidForField(field, value)) add("invalid-value", entry.id, "Value does not match its field schema.", [id]);
			}
			for (const issue of diagnoseContentEntryCompleteness(model, entry)) add("incomplete", entry.id, issue.message, issue.path);
			for (const { schema, field, path, value } of traverseContentValues(model, entry)) {
				if (!isValueValidForField(schema, value)) continue;
				const location = {
					entry: {
						providerId: snapshot.providerId,
						modelId: entry.modelId,
						recordId: entry.id
					},
					fieldId: field.id,
					path
				};
				if (schema.kind === "asset-use") assetUses.push({
					location,
					use: value
				});
				if (schema.kind !== "reference" && schema.kind !== "reference-list") continue;
				(schema.kind === "reference" ? [value] : value).forEach((target, index) => {
					relations.push({
						owner: {
							...location,
							path: schema.kind === "reference-list" ? [...path, index] : path
						},
						target,
						ordered: schema.kind === "reference-list" && schema.ordered
					});
					if (!providers.get(target.providerId)) add("missing-provider", entry.id, "Reference target provider is unavailable.", path);
					else if (!entryRefs.has(contentEntryRefKey(target))) add("missing-entry", entry.id, "Reference target entry is missing or has the wrong model.", path);
				});
			}
		}
	}
	return {
		complete: diagnostics.every((issue) => issue.code === "incomplete"),
		diagnostics,
		relations,
		assetUses,
		modelDependencies,
		fieldDependencies,
		incoming: (ref) => relations.filter((edge) => contentEntryRefKey(edge.target) === contentEntryRefKey(ref))
	};
}
// src/hosted-content/canonical.ts
/** JSON canonicalization used for identities. Rejects values JSON would silently lose. */
function canonicalSerialize(value) {
	const ancestors = /* @__PURE__ */ new Set();
	function encode(item) {
		if (item === null || typeof item === "boolean" || typeof item === "string") return JSON.stringify(item);
		if (typeof item === "number" && Number.isFinite(item)) return JSON.stringify(item);
		if (typeof item !== "object" || item === null || ancestors.has(item)) throw new TypeError("Expected finite, acyclic JSON.");
		const prototype = Object.getPrototypeOf(item);
		if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw new TypeError("Expected plain JSON objects.");
		ancestors.add(item);
		let result;
		if (Array.isArray(item)) {
			const values = [];
			for (let index = 0; index < item.length; index++) values.push(encode(item[index]));
			result = `[${values.join(",")}]`;
		} else result = `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${encode(item[key])}`).join(",")}}`;
		ancestors.delete(item);
		return result;
	}
	return encode(value);
}
// src/hosted-content/types.ts
var HostedContentError = class extends Error {
	code;
	diagnostics;
	restoreDiagnostics;
	constructor(code, message, diagnostics, restoreDiagnostics) {
		super(message);
		this.code = code;
		this.diagnostics = diagnostics;
		this.restoreDiagnostics = restoreDiagnostics;
		this.name = "HostedContentError";
	}
};
/**
* Recognized by name, because the installed package holds this class twice: `hosted-content`, whose copy a host throws,
* and `hosted-authoring/server`, which reports it, are separate bundles, so `instanceof` is false between them.
*/
function isHostedContentError(error) {
	return error instanceof Error && error.name === "HostedContentError" && typeof error.code === "string";
}
/** The identity part of a state; never its content. */
function stateIdentity(state) {
	return {
		draftRevision: state.draftRevision,
		baseline: {
			gitSha: state.baseline.gitSha,
			contentDigest: state.baseline.contentDigest
		},
		definition: state.definition,
		integrationFence: state.integrationFence
	};
}
/** A refusal that names every incomplete Entry (model/record), so a person can go straight to what blocks publishing. */
function incompleteEntriesMessage(lead, diagnostics) {
	const byEntry = /* @__PURE__ */ new Map();
	for (const issue of diagnostics) {
		const key = `${issue.modelId}/${issue.entryId}`;
		byEntry.set(key, [...byEntry.get(key) ?? [], issue.message]);
	}
	const named = [...byEntry].slice(0, 5).map(([entry, messages]) => `${entry}: ${[...new Set(messages)].join(" ")}`);
	const more = byEntry.size > named.length ? ` And ${byEntry.size - named.length} more Entr${byEntry.size - named.length === 1 ? "y" : "ies"}.` : "";
	return `${lead} ${named.join(" ")}${more}`.trim();
}
// src/hosted-content/validation.ts
var token = z.string().min(1).max(256);
var ref$3 = z.object({
	providerId: token,
	modelId: token,
	recordId: token
}).strict();
var expected = z.object({
	draftRevision: token,
	baseline: z.object({
		gitSha: token,
		contentDigest: token
	}).strict(),
	definition: token
}).strict();
var json$2 = z.lazy(() => z.union([
	z.null(),
	z.boolean(),
	z.number().finite(),
	z.string().max(1e5),
	z.array(json$2).max(1e3),
	z.record(z.string().min(1).max(256), json$2)
]));
var values$1 = z.record(token, json$2);
var base$1 = {
	operationKey: token,
	expected
};
z.discriminatedUnion("kind", [
	z.object({
		...base$1,
		kind: z.literal("set-fields"),
		entry: ref$3,
		values: values$1,
		clear: z.array(token).max(200)
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("create-entry"),
		collectionId: token,
		values: values$1,
		before: ref$3.nullable()
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("add-entry"),
		collectionId: token,
		entry: ref$3,
		before: ref$3.nullable()
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("reorder"),
		collectionId: token,
		entries: z.array(ref$3).max(1e3)
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("capture-snapshot")
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("begin-publication"),
		snapshotId: token
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("restore-revision"),
		entry: ref$3,
		revisionId: token
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("unpublish-entry"),
		entry: ref$3
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("remove-entry"),
		entry: ref$3
	}).strict(),
	z.object({
		...base$1,
		kind: z.literal("publish-entry"),
		entry: ref$3
	}).strict()
]);
var pageSchema = {
	cursor: token.optional(),
	limit: z.number().int().min(1).max(100).optional()
};
var perspective$2 = z.enum(["working", "published"]);
var target = z.union([z.object({ revisionId: token }).strict(), z.object({ perspective: perspective$2 }).strict()]);
z.object({
	perspective: perspective$2,
	providerId: token,
	modelId: token,
	...pageSchema
}).strict(), z.object({
	perspective: perspective$2,
	entry: ref$3
}).strict(), z.object({
	entry: ref$3,
	...pageSchema
}).strict(), z.object({
	entry: ref$3,
	from: target,
	to: target
}).strict(), z.object({
	entry: ref$3,
	values: values$1,
	clear: z.array(token).max(200),
	expected
}).strict();
var sameValue = (left, right) => left === void 0 || right === void 0 ? left === right : canonicalSerialize(left) === canonicalSerialize(right);
// src/hosted-content/sync.ts
/** The receipt actor for publishes; the receipt key is the approved plan digest, so a retried apply is recognized. */
var COMPOSER_PUBLISH_ACTOR = "composer-publish";
var copy = (value) => structuredClone(value);
function fail$2(code, message) {
	throw new HostedContentError(code, message);
}
var refKey$1 = (ref) => `${ref.providerId}\u0000${ref.modelId}\u0000${ref.recordId}`;
var byKey = (left, right) => left < right ? -1 : left > right ? 1 : 0;
var label$2 = (ref) => `${ref.providerId}/${ref.modelId}/${ref.recordId}`;
function entryMap(providers) {
	const map = /* @__PURE__ */ new Map();
	for (const provider of providers) for (const entry of provider.entries) {
		const ref = {
			providerId: provider.providerId,
			modelId: entry.modelId,
			recordId: entry.id
		};
		if (map.has(refKey$1(ref))) fail$2("invalid-request", `Entry ${label$2(ref)} appears twice.`);
		map.set(refKey$1(ref), {
			ref,
			entry
		});
	}
	return map;
}
function modelMap(providers) {
	return new Map(providers.flatMap((provider) => provider.models.map((model) => [`${provider.providerId}/${model.id}`, model])));
}
var changedFields = (before, after) => [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(after)])].filter((fieldId) => !sameValue(before[fieldId], after[fieldId])).sort(byKey);
function assertSource(source) {
	if (!source || typeof source !== "object" || !source.origin || typeof source.origin.kind !== "string" || typeof source.origin.id !== "string" || typeof source.origin.captureDigest !== "string" || typeof source.gitSha !== "string" || !source.gitSha || typeof source.definition !== "string" || !source.definition || !Array.isArray(source.providers)) fail$2("invalid-request", "A publish source needs its origin, gitSha, definition and complete providers.");
}
/**
* Entries compared for publishing: what a visitor can tell apart (values, lifecycle, identity). `generation` and
* `updatedAt` are the writing store's bookkeeping, restamped by seeding and saving, and never a change on their own.
*/
var publishedShape = (entry) => {
	if (!entry) return entry;
	const rest = { ...entry };
	delete rest.generation;
	delete rest.updatedAt;
	return rest;
};
var sameEntry = (a, b) => sameValue(publishedShape(a), publishedShape(b));
function supersededStoreDrafts(head) {
	const working = entryMap(head.state.providers), published = entryMap(head.baselineProviders);
	const drafts = [.../* @__PURE__ */ new Set([...working.keys(), ...published.keys()])].filter((key) => !sameEntry(working.get(key)?.entry, published.get(key)?.entry)).sort(byKey).map((key) => `draft ${label$2(working.get(key)?.ref ?? published.get(key).ref)}`);
	const pending = (head.state.lifecycleChanges ?? []).map((item) => `${item.change} ${label$2(item.entry)}`).sort(byKey);
	return [...drafts, ...pending];
}
/** The store must hold only published content: no hosted drafts, pending lifecycle changes or running publication. */
async function assertNotDiverged(storage, head, supersedeStoreDrafts) {
	const working = entryMap(head.state.providers), published = entryMap(head.baselineProviders);
	const differing = [.../* @__PURE__ */ new Set([...working.keys(), ...published.keys()])].filter((key) => !sameEntry(working.get(key)?.entry, published.get(key)?.entry));
	if (differing.length && !supersedeStoreDrafts) fail$2("baseline-conflict", `The store has ${differing.length} Entr${differing.length === 1 ? "y" : "ies"} edited there and never published (${differing.slice(0, 5).map((key) => label$2(working.get(key)?.ref ?? published.get(key).ref)).join(", ")}). Publishing from Composer never overwrites them; nothing was written.`);
	if (head.state.lifecycleChanges?.length && !supersedeStoreDrafts) fail$2("baseline-conflict", "The store has pending unpublish or remove changes made there; nothing was written.");
	if (head.activePublicationId) {
		const publication = await storage.readPublication(head.activePublicationId);
		if (publication && ![
			"integrated",
			"deployed",
			"failed",
			"conflict"
		].includes(publication.status)) fail$2("publication-busy", "A hosted publication is still running in the store; nothing was written.");
	}
}
async function plan$1(source, options, head) {
	await assertNotDiverged(options.storage, head, options.supersedeStoreDrafts === true);
	if (source.basedOn && !sameValue(source.basedOn, head.state.baseline)) fail$2("baseline-conflict", `The store moved since this workspace last published (store ${head.state.baseline.gitSha.slice(0, 12)}, workspace based on ${source.basedOn.gitSha.slice(0, 12)}); nothing was written.`);
	const graph = buildContentGraphIndex(source.providers.map((provider) => ({
		...provider,
		mutationToken: 0
	})));
	if (!graph.complete) fail$2("invalid-value", `The workspace content is not a complete, valid graph; nothing was written. ${graph.diagnostics.filter((issue) => issue.code !== "incomplete").map((issue) => `${issue.recordId}: ${issue.message}`).join(" ")}`.trim());
	try {
		await options.validate?.(copy(source.providers));
	} catch (error) {
		const incomplete = source.providers.flatMap((provider) => provider.entries.flatMap((entry) => {
			const model = provider.models.find((item) => item.id === entry.modelId);
			return model && entry.lifecycle === "published" ? diagnoseContentEntryCompleteness(model, entry) : [];
		}));
		if (!incomplete.length) throw error;
		throw new HostedContentError("incomplete", incompleteEntriesMessage(`The host refused the content (${error instanceof Error ? error.message : String(error)}); nothing was written. Incomplete Entries:`, incomplete), incomplete);
	}
	const before = entryMap(head.baselineProviders), after = entryMap(source.providers);
	const entries = [];
	let unchanged = 0;
	for (const key of [.../* @__PURE__ */ new Set([...before.keys(), ...after.keys()])].sort(byKey)) {
		const previous = before.get(key), next = after.get(key), ref = (next ?? previous).ref;
		if (previous && next && sameEntry(previous.entry, next.entry)) {
			unchanged++;
			continue;
		}
		const fields = changedFields(previous?.entry.values ?? {}, next?.entry.values ?? {});
		const lifecycle = previous?.entry.lifecycle !== next?.entry.lifecycle ? { lifecycle: {
			from: previous?.entry.lifecycle ?? null,
			to: next?.entry.lifecycle ?? null
		} } : {};
		entries.push({
			entry: copy(ref),
			change: !previous ? "added" : !next ? "removed" : "changed",
			fields,
			...lifecycle
		});
	}
	const modelsBefore = modelMap(head.baselineProviders), modelsAfter = modelMap(source.providers);
	const models = {
		added: [...modelsAfter.keys()].filter((key) => !modelsBefore.has(key)).sort(byKey),
		changed: [...modelsAfter.keys()].filter((key) => modelsBefore.has(key) && !sameValue(modelsBefore.get(key), modelsAfter.get(key))).sort(byKey),
		removed: [...modelsBefore.keys()].filter((key) => !modelsAfter.has(key)).sort(byKey)
	};
	const contentDigest = await options.digest(canonicalSerialize(source.providers));
	const superseded = supersededStoreDrafts(head);
	const upToDate = !entries.length && !models.added.length && !models.changed.length && !models.removed.length && source.definition === head.state.definition && !superseded.length;
	const body = {
		schemaVersion: 1,
		origin: copy(source.origin),
		target: {
			headVersion: head.version,
			baseline: copy(head.state.baseline),
			definition: head.state.definition,
			integrationFence: head.state.integrationFence
		},
		next: upToDate ? {
			baseline: copy(head.state.baseline),
			definition: head.state.definition
		} : {
			baseline: {
				gitSha: source.gitSha,
				contentDigest
			},
			definition: source.definition
		},
		models,
		entries,
		...superseded.length ? { supersededStoreDrafts: superseded } : {},
		counts: {
			added: entries.filter((item) => item.change === "added").length,
			changed: entries.filter((item) => item.change === "changed").length,
			removed: entries.filter((item) => item.change === "removed").length,
			unchanged
		},
		upToDate
	};
	return {
		...body,
		digest: await options.digest(canonicalSerialize(body))
	};
}
/** Read-only: what publishing `source` would change in the store, with the digest a reviewer approves. */
async function planComposerPublish(source, options) {
	assertSource(source);
	return plan$1(copy(source), options, copy(await options.storage.readHead()));
}
/**
* Applies a reviewed plan. The plan is recomputed from the current source and store; a different digest refuses
* (the workspace or the store changed since review). The commit is conditional on the planned head version and is
* never retried, so a write that lands in between refuses with nothing written. A retry after an unknown outcome
* is recognized by its receipt and reports `already-applied`.
*/
async function applyComposerPublish(source, approvedDigest, options) {
	assertSource(source);
	if (typeof approvedDigest !== "string" || !approvedDigest) fail$2("invalid-request", "Applying needs the digest of the reviewed plan.");
	const receipt = await options.storage.readReceipt(COMPOSER_PUBLISH_ACTOR, approvedDigest);
	if (receipt) return {
		status: "already-applied",
		digest: approvedDigest,
		state: stateIdentity(receipt.result.state),
		publishedBy: typeof receipt.result.publishedBy === "string" && receipt.result.publishedBy ? receipt.result.publishedBy : null
	};
	const head = copy(await options.storage.readHead());
	const current = await plan$1(copy(source), options, head);
	if (current.digest !== approvedDigest) fail$2("baseline-conflict", `The workspace or the store changed since review (plan ${current.digest.slice(0, 12)}, approved ${approvedDigest.slice(0, 12)}); plan and review again. Nothing was written.`);
	if (current.upToDate) return {
		status: "up-to-date",
		digest: approvedDigest,
		plan: current,
		state: stateIdentity(head.state)
	};
	const providers = copy(source.providers), createdAt = options.now(), revisionSource = options.source ?? "composer-publish";
	const before = entryMap(head.state.providers), revisions = [];
	for (const { entry: ref } of current.entries) {
		const next = entryMap(providers).get(refKey$1(ref))?.entry, previous = before.get(refKey$1(ref))?.entry;
		if (!next || previous && sameValue(previous.values, next.values)) continue;
		let parent = (await options.storage.listRevisions(ref, { limit: 1 }))[0] ?? null;
		if (!parent && previous) {
			parent = {
				id: options.createId(),
				entry: copy(ref),
				sequence: 1,
				parentId: null,
				values: copy(previous.values),
				definition: head.state.definition,
				createdAt,
				actor: null,
				source: revisionSource,
				operation: {
					kind: "initial",
					key: null
				}
			};
			revisions.push(parent);
		}
		revisions.push({
			id: options.createId(),
			entry: copy(ref),
			sequence: (parent?.sequence ?? 0) + 1,
			parentId: parent?.id ?? null,
			values: copy(next.values),
			definition: source.definition,
			createdAt,
			actor: options.actorId ? { id: options.actorId } : null,
			source: revisionSource,
			operation: {
				kind: "composer-publish",
				key: approvedDigest
			}
		});
	}
	const state = {
		draftRevision: options.createId(),
		baseline: copy(current.next.baseline),
		definition: current.next.definition,
		integrationFence: head.state.integrationFence + 1,
		providers
	};
	const version = options.createId();
	if (version === head.version) fail$2("configuration-required", "The host ID factory returned the current store version.");
	if (!await options.storage.commit({
		expectedVersion: head.version,
		head: {
			version,
			state,
			baselineProviders: copy(providers),
			activePublicationId: head.activePublicationId
		},
		receipt: {
			actorId: "composer-publish",
			operationKey: approvedDigest,
			fingerprint: approvedDigest,
			result: {
				state: stateIdentity(state),
				...options.actorId ? { publishedBy: options.actorId } : {}
			}
		},
		...revisions.length ? { revisions } : {}
	})) fail$2("baseline-conflict", "The store changed after planning; nothing was written. Plan and review again.");
	return {
		status: "applied",
		digest: approvedDigest,
		plan: current,
		state: stateIdentity(state),
		publishedBy: options.actorId ?? null
	};
}
Object.freeze({
	validation: 422,
	"unsupported-version": 422,
	blocked: 409,
	conflict: 409,
	"recovery-required": 409,
	"commit-uncertain": 409,
	"not-found": 404,
	"body-too-large": 413,
	unavailable: 503,
	"read-failed": 503,
	"write-failed": 500,
	"transaction-failed": 500,
	unknown: 500
});
// src/composer/model/types.ts
/**
* The stable slot id used when an `InsertionTarget` addresses the virtual
* document root (`document.root`). It is a pseudo-slot id, never a real
* component slot.
*/
var VIRTUAL_ROOT_SLOT_ID = "root";
function freezeContractValue(value) {
	if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
		for (const child of Object.values(value)) freezeContractValue(child);
		Object.freeze(value);
	}
	return value;
}
/** Parses a component pack and builds an identity-preserving lookup index. */
function createComponentCatalog(source) {
	const pack = freezeContractValue(structuredClone(componentPackManifestSchema.parse(source)));
	const entries = pack.components;
	const byId = /* @__PURE__ */ new Map();
	for (const entry of entries) {
		if (byId.has(entry.id)) throw new TypeError(`Duplicate component id: ${entry.id}`);
		byId.set(entry.id, entry);
	}
	return {
		pack,
		get: (id) => byId.get(id),
		has: (id) => byId.has(id),
		ids: () => [...byId.keys()]
	};
}
// src/composer/model/index-model.ts
/**
* Canonical slot ordering for a node: declared slots first (in manifest
* declaration order), then any extra slot ids present on the node but not
* declared (opaque/removed slots) appended in stable alphabetical order. The
* traversal AND the JSX generator both use this so tree order and source order
* agree for named-slot fixtures (an acceptance requirement).
*/
function orderedSlotIds(node, entry) {
	const present = Object.keys(node.slots);
	const declared = (entry?.slots ?? []).map((s) => s.id).filter((id) => id in node.slots);
	const declaredSet = new Set(declared);
	const extra = present.filter((id) => !declaredSet.has(id)).sort();
	return [...declared, ...extra];
}
/**
* Pre-order visit of every node. `visit` receives the node and its location.
* Children within a node are traversed in canonical slot order (see
* `orderedSlotIds`) so the flattened order is deterministic and matches source
* generation. The virtual root is not itself visited (it is not a node).
*/
function traverse(document, manifest, visit) {
	const walk = (children, parentId, slotId, depth) => {
		children.forEach((node, index) => {
			visit(node, {
				node,
				parentId,
				slotId,
				index,
				depth
			});
			const entry = manifest.get(node.componentId);
			for (const childSlotId of orderedSlotIds(node, entry)) walk(node.slots[childSlotId] ?? [], node.id, childSlotId, depth + 1);
		});
	};
	walk(document.root, null, VIRTUAL_ROOT_SLOT_ID, 0);
}
/** Builds the ephemeral index. Throws on duplicate ids (a broken invariant). */
function indexDocument(document, manifest) {
	const byId = /* @__PURE__ */ new Map();
	const order = [];
	traverse(document, manifest, (node, location) => {
		if (byId.has(node.id)) throw new Error(`Duplicate node id "${node.id}" in Composition document`);
		byId.set(node.id, location);
		order.push(node.id);
	});
	return {
		byId,
		order
	};
}
/** Resolve a node (and its location) by id, or `undefined` if absent. */
function findLocation(document, manifest, nodeId) {
	return indexDocument(document, manifest).byId.get(nodeId);
}
// src/composer/model/node-props.ts
var reservedProps = new Set(RESERVED_PERSISTED_KEYS);
function compareUnicodeCodePoints$1(left, right) {
	const leftPoints = [...left].map((point) => point.codePointAt(0));
	const rightPoints = [...right].map((point) => point.codePointAt(0));
	const length = Math.min(leftPoints.length, rightPoints.length);
	for (let index = 0; index < length; index += 1) if (leftPoints[index] !== rightPoints[index]) return leftPoints[index] - rightPoints[index];
	return leftPoints.length - rightPoints.length;
}
function equalJson(left, right) {
	if (Object.is(left, right)) return true;
	if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
	if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => equalJson(value, right[index]));
	const leftObject = left;
	const rightObject = right;
	const leftKeys = Object.keys(leftObject).sort(compareUnicodeCodePoints$1);
	const rightKeys = Object.keys(rightObject).sort(compareUnicodeCodePoints$1);
	return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && equalJson(leftObject[key], rightObject[key]));
}
/**
* Validate persisted scalar props against one manifest component contract.
* Static props are legitimate only when the manifest supplies their exact
* trusted default; callers cannot smuggle a replacement static value through
* a Composition document.
*/
function validateNodeProps(node, component) {
	const issues = [];
	const fields = new Map(component.fields.map((field) => [field.prop, field]));
	const slotProps = new Set(component.slots.map((slot) => slot.prop));
	const staticProps = new Set((component.staticProps ?? []).map((entry) => entry.prop));
	for (const prop of Object.keys(node.props).sort(compareUnicodeCodePoints$1)) {
		const value = node.props[prop];
		if (reservedProps.has(prop)) {
			issues.push({
				code: "reserved-prop",
				prop,
				message: `Prop "${prop}" is reserved and cannot be persisted.`
			});
			continue;
		}
		if (slotProps.has(prop)) {
			issues.push({
				code: "slot-backed-prop",
				prop,
				message: `Prop "${prop}" is structural slot content and cannot be persisted as a scalar prop.`
			});
			continue;
		}
		const field = fields.get(prop);
		if (field) {
			try {
				validateFieldValue(field, value, `$props.${prop}`);
			} catch (error) {
				if (!(error instanceof ContractValidationError)) throw error;
				issues.push({
					code: "invalid-field-value",
					prop,
					message: `Prop "${prop}" does not match its field contract: ${error.message}`
				});
			}
			continue;
		}
		if (staticProps.has(prop)) {
			if (!Object.hasOwn(component.defaults, prop) || !equalJson(value, component.defaults[prop])) issues.push({
				code: "static-prop-mismatch",
				prop,
				message: `Static prop "${prop}" must match its manifest default.`
			});
			continue;
		}
		issues.push({
			code: "unknown-prop",
			prop,
			message: `Prop "${prop}" is not declared by component "${node.componentId}".`
		});
	}
	return issues.length === 0 ? {
		ok: true,
		issues: []
	} : {
		ok: false,
		issues
	};
}
// src/composer/model/validate.ts
var reservedPersistedKeys = new Set(RESERVED_PERSISTED_KEYS);
function hasOnlyKeys(value, required, optional = []) {
	return required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}
/** The caller has made sure that the whole document is JSON-safe. */
function isValidNodeShape(value, seenIds, seenRefs) {
	if (!isPlainObject(value)) return false;
	if (seenRefs.has(value)) return false;
	seenRefs.add(value);
	const node = value;
	if (!hasOnlyKeys(node, [
		"id",
		"componentId",
		"componentVersion",
		"props",
		"slots"
	])) return false;
	if (typeof node.id !== "string" || node.id.length === 0) return false;
	if (seenIds.has(node.id)) return false;
	seenIds.add(node.id);
	if (typeof node.componentId !== "string" || node.componentId.length === 0) return false;
	if (typeof node.componentVersion !== "number" || !Number.isSafeInteger(node.componentVersion) || node.componentVersion <= 0) return false;
	if (!isPlainObject(node.props)) return false;
	if (Object.keys(node.props).some((key) => reservedPersistedKeys.has(key))) return false;
	if (!isPlainObject(node.slots)) return false;
	for (const children of Object.values(node.slots)) {
		if (!Array.isArray(children)) return false;
		for (const child of children) if (!isValidNodeShape(child, seenIds, seenRefs)) return false;
	}
	return true;
}
function isValidOutletTarget(value) {
	if (!isPlainObject(value) || !hasOnlyKeys(value, ["parentId", "slotId"])) return false;
	return typeof value.parentId === "string" && value.parentId.length > 0 && typeof value.slotId === "string" && value.slotId.length > 0;
}
function isValidOutlet(value) {
	if (!isPlainObject(value) || !hasOnlyKeys(value, [
		"id",
		"label",
		"target"
	])) return false;
	return typeof value.id === "string" && value.id.length > 0 && typeof value.label === "string" && isValidOutletTarget(value.target);
}
function isValidPublication(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if (value.kind === "global-template") return hasOnlyKeys(value, ["kind", "outlet"]) && isValidOutlet(value.outlet);
	return value.kind === "pattern" && hasOnlyKeys(value, ["kind"]);
}
function isValidBinding(value) {
	if (!isPlainObject(value) || !hasOnlyKeys(value, ["sourceRecordId", "outletId"])) return false;
	return isSafeRecordId(value.sourceRecordId) && typeof value.outletId === "string" && value.outletId.length > 0;
}
/**
* True when `value` is a well-formed `CompositionDocument` of the SUPPORTED
* schema version: correct shape, JSON-safe props, globally unique node ids, and
* no structural cycles. Unknown component ids do NOT fail this check.
*/
function isStructurallyValidDocument$1(value) {
	if (!isPlainObject(value) || !isJsonSafe(value)) return false;
	const doc = value;
	if (!hasOnlyKeys(doc, [
		"schemaVersion",
		"id",
		"name",
		"root"
	], ["publication", "binding"])) return false;
	if (doc.schemaVersion !== 2) return false;
	if (typeof doc.id !== "string" || doc.id.length === 0 || typeof doc.name !== "string") return false;
	if (!Array.isArray(doc.root)) return false;
	if (Object.hasOwn(doc, "publication") && !isValidPublication(doc.publication)) return false;
	if (Object.hasOwn(doc, "binding") && !isValidBinding(doc.binding)) return false;
	const seenIds = /* @__PURE__ */ new Set();
	const seenRefs = /* @__PURE__ */ new Set();
	for (const node of doc.root) if (!isValidNodeShape(node, seenIds, seenRefs)) return false;
	return true;
}
/** Classify a single node against the manifest. Pure; ignores children. */
function classifyNode(node, manifest) {
	const reasons = [];
	const entry = manifest.get(node.componentId);
	if (!entry) {
		reasons.push({
			code: "unknown-component",
			message: `Unknown component "${node.componentId}" — not in the manifest`
		});
		return {
			nodeId: node.id,
			componentId: node.componentId,
			opaque: true,
			reasons
		};
	}
	if (node.componentVersion !== entry.schemaVersion) reasons.push({
		code: "unsupported-version",
		message: `Node uses "${node.componentId}" v${node.componentVersion}, but the manifest provides v${entry.schemaVersion}`
	});
	const propValidation = validateNodeProps(node, entry);
	for (const issue of propValidation.issues) reasons.push({
		code: "invalid-prop",
		message: issue.message
	});
	const declaredIds = new Set(entry.slots.map((s) => s.id));
	for (const slotId of Object.keys(node.slots)) if (!declaredIds.has(slotId)) reasons.push({
		code: "removed-slot",
		message: `Slot "${slotId}" is no longer declared on "${node.componentId}"`,
		slotId
	});
	for (const slot of entry.slots) {
		const children = node.slots[slot.id] ?? [];
		if (slot.cardinality === "single" && children.length > 1) reasons.push({
			code: "cardinality-violation",
			message: `Slot "${slot.id}" is single but holds ${children.length} children`,
			slotId: slot.id
		});
		if (slot.max !== void 0 && children.length > slot.max) reasons.push({
			code: "cardinality-violation",
			message: `Slot "${slot.id}" holds at most ${slot.max} ${slot.max === 1 ? "child" : "children"} but holds ${children.length}`,
			slotId: slot.id
		});
		if (slot.accepts) {
			const allowed = new Set(slot.accepts);
			for (const child of children) if (!allowed.has(child.componentId)) reasons.push({
				code: "unaccepted-child",
				message: `Slot "${slot.id}" does not accept "${child.componentId}"`,
				slotId: slot.id
			});
		}
	}
	return {
		nodeId: node.id,
		componentId: node.componentId,
		opaque: reasons.length > 0,
		reasons
	};
}
/**
* Classify every node in the document. `canExport` is false when any node is
* opaque — the JSX generator uses it to refuse a misleading export rather than
* silently dropping preserved data.
*/
function diagnoseDocument(document, manifest, options = {}) {
	if (!isStructurallyValidDocument$1(document)) {
		const malformed = {
			nodeId: "__document__",
			componentId: "",
			opaque: true,
			reasons: [{
				code: "malformed-node",
				message: "Composition data is not structurally safe for rendering or export."
			}]
		};
		return {
			byId: /* @__PURE__ */ new Map([[malformed.nodeId, malformed]]),
			opaqueIds: [malformed.nodeId],
			hasOpaque: true,
			canExport: false,
			reuseReasons: [],
			hasReuseIssues: false
		};
	}
	const byId = /* @__PURE__ */ new Map();
	const nodesById = /* @__PURE__ */ new Map();
	const opaqueIds = [];
	const walk = (children) => {
		for (const node of children) {
			const diagnostic = classifyNode(node, manifest);
			byId.set(node.id, diagnostic);
			nodesById.set(node.id, node);
			if (diagnostic.opaque) opaqueIds.push(node.id);
			const entry = manifest.get(node.componentId);
			for (const slotId of orderedSlotIds(node, entry)) walk(node.slots[slotId] ?? []);
		}
	};
	walk(document.root);
	const reuseReasons = [];
	const containingRecordId = options.containingRecordId ?? document.id;
	if (document.publication && document.binding) reuseReasons.push({
		code: "publication-binding-conflict",
		message: "A Composition cannot be both a reusable source and a live consumer binding."
	});
	if (document.binding && document.binding.sourceRecordId === containingRecordId) reuseReasons.push({
		code: "self-binding",
		message: "A Composition cannot bind to itself as its Global template source."
	});
	if (document.publication?.kind === "pattern" && document.root.length === 0) reuseReasons.push({
		code: "empty-pattern-root",
		message: "A Pattern must retain at least one root component before it can be offered for insertion."
	});
	if (document.publication?.kind === "global-template") {
		const { parentId, slotId } = document.publication.outlet.target;
		const parent = nodesById.get(parentId);
		const targetDeclared = (parent ? manifest.get(parent.componentId) : void 0)?.slots.some((slot) => slot.id === slotId) ?? false;
		const targetChildren = parent?.slots[slotId];
		if (!parent || !targetDeclared || targetChildren !== void 0 && targetChildren.length > 0) reuseReasons.push({
			code: "stale-outlet-target",
			message: `Global template outlet target "${parentId}/${slotId}" is no longer a declared empty component slot.`
		});
	}
	return {
		byId,
		opaqueIds,
		hasOpaque: opaqueIds.length > 0,
		canExport: opaqueIds.length === 0,
		reuseReasons,
		hasReuseIssues: reuseReasons.length > 0
	};
}
function rootMaxError(max) {
	return `The bound Global template outlet holds at most ${max} root ${max === 1 ? "component" : "components"}`;
}
/** Validate an existing consumer-root forest against a resolved source outlet. */
function validateRootForest(roots, policy) {
	if (policy.kind === "unrestricted") return { ok: true };
	if (policy.kind === "unresolved") return {
		ok: false,
		error: "Cannot insert at the consumer root until its Global template outlet is resolved"
	};
	if (policy.cardinality === "single" && roots.length > 1) return {
		ok: false,
		error: "The bound Global template outlet accepts only one root component"
	};
	if (policy.max !== void 0 && roots.length > policy.max) return {
		ok: false,
		error: rootMaxError(policy.max)
	};
	if (policy.accepts) {
		for (const root of roots) if (!policy.accepts.includes(root.componentId)) return {
			ok: false,
			error: `The bound Global template outlet does not accept "${root.componentId}" at the consumer root`
		};
	}
	return { ok: true };
}
// src/composer/reuse/materialize.ts
/**
* Encode arbitrary string identities without relying on URI encoding (which
* rejects lone surrogate code units). The result is safe to concatenate into a
* runtime key and injective for all JavaScript strings.
*/
function identitySegment(value) {
	return Array.from(value, (character) => character.codePointAt(0).toString(16).padStart(6, "0")).join("");
}
function createLocalRuntimeOwner(recordId) {
	return {
		kind: "local",
		recordId,
		namespace: `local:${identitySegment(recordId)}`
	};
}
function createGlobalTemplateRuntimeOwner(sourceRecordId) {
	return {
		kind: "global-template",
		sourceRecordId,
		namespace: `global-template:${identitySegment(sourceRecordId)}`
	};
}
/** Stable owner-qualified identity for runtime keys, DOM attributes, and error boundaries. */
function materializedRuntimeKey(owner, nodeId) {
	return `${owner.namespace}:node:${identitySegment(nodeId)}`;
}
function cloneDocument$1(document) {
	return cloneJson(document);
}
function cloneOutlet(outlet) {
	return cloneJson(outlet);
}
function sameTarget(a, b) {
	return a.parentId === b.parentId && a.slotId === b.slotId;
}
function sameBinding$1(a, b) {
	return a.sourceRecordId === b.sourceRecordId && a.outletId === b.outletId;
}
/** The resolver guarantees this normally; materialization rechecks stale input before replacing a slot. */
function hasEmptyOutletTarget(document, outlet) {
	let found = false;
	let empty = false;
	const visit = (nodes) => {
		for (const node of nodes) {
			if (node.id === outlet.target.parentId) {
				found = true;
				const children = node.slots[outlet.target.slotId];
				empty = children === void 0 || Array.isArray(children) && children.length === 0;
			}
			for (const children of Object.values(node.slots)) visit(children);
		}
	};
	visit(document.root);
	return found && empty;
}
function materializeNodes(nodes, owner, outlet, localNodes, localOwner, projection) {
	return nodes.map((node) => {
		const slots = {};
		const ownsOutlet = outlet !== void 0 && node.id === outlet.target.parentId;
		let projectedOutlet = false;
		for (const [slotId, children] of Object.entries(node.slots)) if (ownsOutlet && slotId === outlet.target.slotId) {
			projectedOutlet = true;
			projection.count += 1;
			slots[slotId] = materializeNodes(localNodes, localOwner, void 0, [], localOwner, { count: 0 });
		} else slots[slotId] = materializeNodes(children, owner, outlet, localNodes, localOwner, projection);
		if (ownsOutlet && !projectedOutlet) {
			projection.count += 1;
			slots[outlet.target.slotId] = materializeNodes(localNodes, localOwner, void 0, [], localOwner, { count: 0 });
		}
		return {
			id: node.id,
			componentId: node.componentId,
			componentVersion: node.componentVersion,
			props: cloneJson(node.props),
			slots,
			owner: { ...owner },
			runtimeKey: materializedRuntimeKey(owner, node.id)
		};
	});
}
function localView(consumer) {
	const localDocument = cloneDocument$1(consumer.document);
	const localRuntime = createLocalRuntimeOwner(consumer.id);
	return {
		localDocument,
		localRuntime,
		renderRoot: materializeNodes(localDocument.root, localRuntime, void 0, [], localRuntime, { count: 0 })
	};
}
function diagnosticMessage(status) {
	switch (status) {
		case "missing-template": return "The linked Global template is unavailable.";
		case "missing-outlet": return "The linked Global template no longer exposes this outlet.";
		case "invalid-template": return "The linked Global template is invalid.";
		case "nested-template": return "Linked Global templates cannot nest.";
		case "self-reference": return "A Composition cannot use itself as its Global template.";
		case "incompatible-local-root": return "The local root does not fit the linked Global template outlet.";
		case "invalid-materialization": return "The linked Global template could not be materialized safely.";
	}
}
function blockedView(consumer, binding, code) {
	const output = {
		preview: "blocked",
		export: "blocked"
	};
	const affordances = {
		retry: true,
		detach: "remove-broken-binding"
	};
	return {
		status: "blocked",
		...localView(consumer),
		output,
		affordances,
		diagnostic: {
			code,
			message: diagnosticMessage(code),
			binding: cloneJson(binding),
			output,
			affordances
		}
	};
}
/**
* Recheck the resolved contract before projection. Normal flows receive this
* union from the resolver, but this guard keeps manually edited/stale records
* deterministic instead of recursing through malformed source data.
*/
function resolvedProjection(consumer, resolution) {
	const binding = consumer.document.binding;
	if (!binding || !sameBinding$1(binding, resolution.binding)) return { message: "The consumer binding no longer matches the resolved result." };
	if (!isStructurallyValidDocument$1(consumer.document) || !isStructurallyValidDocument$1(resolution.source.document)) return { message: "The source or consumer document is structurally invalid." };
	if (resolution.source.id !== binding.sourceRecordId || resolution.source.id === consumer.id) return { message: "The resolved source identity is invalid." };
	if (resolution.source.document.binding) return { message: "A Global template source cannot itself be bound to another template." };
	const publication = resolution.source.document.publication;
	if (publication?.kind !== "global-template" || publication.outlet.id !== binding.outletId || publication.outlet.id !== resolution.outlet.id || publication.outlet.label !== resolution.outlet.label || !sameTarget(publication.outlet.target, resolution.outlet.target) || !hasEmptyOutletTarget(resolution.source.document, publication.outlet)) return { message: "The resolved source no longer exposes the requested outlet." };
	return {
		localDocument: cloneDocument$1(consumer.document),
		sourceDocument: cloneDocument$1(resolution.source.document),
		sourceRecordId: resolution.source.id,
		outlet: cloneOutlet(publication.outlet)
	};
}
function isProjectionFailure(value) {
	return "message" in value;
}
/**
* Materialize a strict JSON preview/view input from a canonical consumer and a
* resolver result. A resolved result carries both clone-owned documents and a
* transient projected tree; every other binding outcome renders local content
* bare and blocks only linked preview/export.
*/
function materializeGlobalTemplateView(consumer, resolution) {
	if (resolution.status === "unbound") {
		if (consumer.document.binding) return blockedView(consumer, consumer.document.binding, "invalid-materialization");
		return {
			status: "local",
			...localView(consumer),
			output: {
				preview: "available",
				export: "available"
			},
			affordances: {
				retry: false,
				detach: "none"
			}
		};
	}
	if (!consumer.document.binding) return {
		status: "local",
		...localView(consumer),
		output: {
			preview: "available",
			export: "available"
		},
		affordances: {
			retry: false,
			detach: "none"
		}
	};
	if (resolution.status !== "resolved") return blockedView(consumer, consumer.document.binding, sameBinding$1(consumer.document.binding, resolution.binding) ? resolution.status : "invalid-materialization");
	const projection = resolvedProjection(consumer, resolution);
	if (isProjectionFailure(projection)) return blockedView(consumer, resolution.binding, "invalid-materialization");
	const localRuntime = createLocalRuntimeOwner(consumer.id);
	const sourceRuntime = createGlobalTemplateRuntimeOwner(projection.sourceRecordId);
	const outletProjection = { count: 0 };
	const renderRoot = materializeNodes(projection.sourceDocument.root, sourceRuntime, projection.outlet, projection.localDocument.root, localRuntime, outletProjection);
	if (outletProjection.count !== 1) return blockedView(consumer, resolution.binding, "invalid-materialization");
	return {
		status: "resolved",
		localDocument: projection.localDocument,
		localRuntime,
		sourceDocument: projection.sourceDocument,
		sourceRuntime,
		outlet: projection.outlet,
		renderRoot,
		localRootTarget: {
			owner: localRuntime,
			parentId: null,
			slotId: VIRTUAL_ROOT_SLOT_ID
		},
		output: {
			preview: "available",
			export: "available"
		},
		affordances: {
			retry: false,
			detach: "snapshot"
		}
	};
}
// src/composer/reuse/resolver.ts
function base(consumer) {
	return {
		binding: consumer.document.binding,
		localRoot: consumer.document.root
	};
}
/**
* Pure, non-mutating source/outlet validation. The parent provider adapter
* supplies a saved source record; this layer has no storage or framework I/O.
*/
function resolveGlobalTemplate(options) {
	const { consumer, source, manifest } = options;
	const binding = consumer.document.binding;
	if (!binding) return {
		status: "unbound",
		binding: void 0,
		localRoot: consumer.document.root
	};
	const preserved = base(consumer);
	if (binding.sourceRecordId === consumer.id) return {
		status: "self-reference",
		...preserved
	};
	if (source.id !== binding.sourceRecordId) return {
		status: "missing-template",
		reason: "source-id-mismatch",
		...preserved
	};
	if (source.document.binding) return {
		status: "nested-template",
		source,
		...preserved
	};
	const publication = source.document.publication;
	if (publication?.kind !== "global-template") return {
		status: "invalid-template",
		source,
		reason: "not-global-template",
		...preserved
	};
	const outlet = publication.outlet;
	if (outlet.id !== binding.outletId) return {
		status: "missing-outlet",
		source,
		...preserved
	};
	if (!diagnoseDocument(source.document, manifest).canExport) return {
		status: "invalid-template",
		source,
		reason: "invalid-outlet-target",
		...preserved
	};
	const owner = findLocation(source.document, manifest, outlet.target.parentId)?.node;
	const entry = owner ? manifest.get(owner.componentId) : void 0;
	const slot = entry?.slots.find((candidate) => candidate.id === outlet.target.slotId);
	if (!owner || !entry || !slot || (owner.slots[outlet.target.slotId]?.length ?? 0) > 0) return {
		status: "invalid-template",
		source,
		reason: "invalid-outlet-target",
		...preserved
	};
	const rootPolicy = {
		kind: "resolved",
		...slot.accepts ? { accepts: [...slot.accepts] } : {},
		cardinality: slot.cardinality,
		...slot.min === void 0 ? {} : { min: slot.min },
		...slot.max === void 0 ? {} : { max: slot.max },
		origin: {
			componentId: entry.id,
			componentTitle: entry.title,
			slotId: slot.id,
			slotLabel: slot.label,
			viaTemplate: {
				sourceName: source.document.name,
				outletLabel: outlet.label
			}
		}
	};
	const localValidation = validateRootForest(consumer.document.root, rootPolicy);
	if (!localValidation.ok) return {
		status: "incompatible-local-root",
		source,
		outlet,
		rootPolicy,
		message: localValidation.error ?? "The local roots do not fit the published outlet.",
		...preserved
	};
	return {
		status: "resolved",
		source,
		outlet,
		rootPolicy,
		...preserved
	};
}
/** Map a provider load outcome into the same deterministic, content-preserving resolution union. */
function resolveGlobalTemplateLoad(consumer, source, manifest) {
	const binding = consumer.document.binding;
	if (!binding) return {
		status: "unbound",
		binding: void 0,
		localRoot: consumer.document.root
	};
	const preserved = base(consumer);
	if (binding.sourceRecordId === consumer.id) return {
		status: "self-reference",
		...preserved
	};
	if (source.status === "not-found") return {
		status: "missing-template",
		reason: "not-found",
		...preserved
	};
	if (source.status === "invalid") return {
		status: "missing-template",
		reason: "invalid-record",
		...preserved
	};
	if (source.status === "future-schema") return {
		status: "missing-template",
		reason: "future-schema",
		...preserved
	};
	return resolveGlobalTemplate({
		consumer,
		source: source.record,
		manifest
	});
}
// src/browser/asset-download.mjs
/**
* Self-contained browser handler. JSX export embeds this function's source,
* so keep every dependency inside the function or on browser globals.
* @param {MouseEvent} event
* @param {number} maxBytes
*/
async function downloadAsset(event, maxBytes) {
	if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	const anchor = event.currentTarget;
	if (!(anchor instanceof HTMLAnchorElement)) return;
	event.preventDefault();
	if (anchor.getAttribute("aria-busy") === "true") return;
	let status = anchor.querySelector("[data-asset-download-status]");
	if (!status || status.getAttribute("data-asset-download-status") !== "true") {
		status = document.createElement("span");
		status.setAttribute("data-asset-download-status", "true");
		status.setAttribute("role", "status");
		anchor.append(status);
	}
	status.textContent = " Downloading…";
	anchor.setAttribute("aria-busy", "true");
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 3e4);
	let reader;
	try {
		const url = new URL(anchor.href, document.baseURI);
		if (url.origin !== location.origin || url.protocol !== "blob:" && !/^\/uploaded-assets\/sha256-[a-f0-9]{64}\.[a-z0-9]+$/.test(url.pathname)) throw new Error("Invalid asset URL");
		const response = await fetch(url.href, {
			signal: controller.signal,
			credentials: "same-origin",
			redirect: "error"
		});
		if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) throw new Error("Asset unavailable or too large");
		reader = response.body.getReader();
		const chunks = [];
		let size = 0;
		for (;;) {
			const { value, done } = await reader.read();
			if (done || !value) break;
			size += value.byteLength;
			if (size > maxBytes) {
				await reader.cancel();
				throw new Error("Asset too large");
			}
			chunks.push(new Uint8Array(value).buffer);
		}
		const blob = new Blob(chunks, { type: response.headers.get("content-type") || "application/octet-stream" });
		const objectUrl = URL.createObjectURL(blob);
		const temporary = document.createElement("a");
		temporary.href = objectUrl;
		temporary.download = anchor.download;
		temporary.hidden = true;
		try {
			document.body.append(temporary);
			temporary.click();
		} finally {
			temporary.remove();
			setTimeout(() => URL.revokeObjectURL(objectUrl), 1e3);
		}
		status.textContent = " Download started.";
	} catch {
		status.textContent = " Download failed. Select the link to retry.";
	} finally {
		controller.abort();
		reader?.releaseLock();
		clearTimeout(timeout);
		anchor.removeAttribute("aria-busy");
	}
}
// src/assets/model/asset-kinds.mjs
/** @typedef {"image" | "document" | "archive" | "text"} AssetKindName */
/** @typedef {{ extension: string, kind: AssetKindName, previewable: boolean, inline: boolean }} AssetKindDescriptor */
/** @type {Readonly<Record<string, AssetKindDescriptor>>} */
var ASSET_KINDS = Object.freeze({
	"image/png": Object.freeze({
		extension: "png",
		kind: "image",
		previewable: true,
		inline: true
	}),
	"image/jpeg": Object.freeze({
		extension: "jpg",
		kind: "image",
		previewable: true,
		inline: true
	}),
	"image/gif": Object.freeze({
		extension: "gif",
		kind: "image",
		previewable: true,
		inline: true
	}),
	"image/webp": Object.freeze({
		extension: "webp",
		kind: "image",
		previewable: true,
		inline: true
	}),
	"application/pdf": Object.freeze({
		extension: "pdf",
		kind: "document",
		previewable: true,
		inline: true
	}),
	"application/zip": Object.freeze({
		extension: "zip",
		kind: "archive",
		previewable: false,
		inline: false
	}),
	"text/plain": Object.freeze({
		extension: "txt",
		kind: "text",
		previewable: false,
		inline: false
	}),
	"text/csv": Object.freeze({
		extension: "csv",
		kind: "text",
		previewable: false,
		inline: false
	}),
	"application/json": Object.freeze({
		extension: "json",
		kind: "text",
		previewable: false,
		inline: false
	})
});
/** @type {readonly string[]} */
var ASSET_TYPES = Object.freeze(Object.keys(ASSET_KINDS));
/** @type {Readonly<Record<string, string>>} */
var ASSET_EXTENSION_BY_TYPE = Object.freeze(Object.fromEntries(Object.entries(ASSET_KINDS).map(([mimeType, descriptor]) => [mimeType, descriptor.extension])));
/** @type {Readonly<Record<string, string>>} */
var ASSET_CONTENT_TYPE_BY_EXTENSION = Object.freeze(Object.fromEntries(Object.entries(ASSET_KINDS).map(([mimeType, descriptor]) => [descriptor.extension, mimeType])));
var extensionAlternation = [...new Set(Object.values(ASSET_KINDS).map(({ extension }) => extension))].map((extension) => extension.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
ASSET_TYPES.join(",");
/** Regex source for one checksum-derived file name, without anchors. */
var ASSET_CHECKSUM_FILE_NAME_SOURCE = `sha256-[a-f0-9]{64}\\.(?:${extensionAlternation})`;
/** Regex source for one checksum-derived asset URL, without anchors. */
var ASSET_CHECKSUM_URL_SOURCE = `/uploaded-assets/${ASSET_CHECKSUM_FILE_NAME_SOURCE}`;
new RegExp(`^${ASSET_CHECKSUM_FILE_NAME_SOURCE}$`);
var ASSET_CHECKSUM_URL_PATTERN = new RegExp(`^${ASSET_CHECKSUM_URL_SOURCE}$`);
new RegExp(`^asset-${ASSET_CHECKSUM_FILE_NAME_SOURCE}$`);
var ASSET_AUTHORING_URL_PATTERN = /^\/uploaded-assets\/asset-[a-z0-9](?:[a-z0-9_-]{0,126}[a-z0-9])?$/;
/** @param {string} mimeType @returns {AssetKindDescriptor | undefined} */
function assetKindForMime(mimeType) {
	return ASSET_KINDS[mimeType];
}
/**
* Return the deterministic download name for a stored version. Inline kinds
* intentionally have no Content-Disposition header.
* @param {string} mimeType
* @param {string} checksum
* @returns {string | undefined}
*/
function assetContentDisposition(mimeType, checksum) {
	const descriptor = assetKindForMime(mimeType);
	if (!descriptor || descriptor.inline) return void 0;
	return `attachment; filename="${checksum}.${descriptor.extension}"`;
}
// src/assets/model/types.ts
/** The upload ceiling used by the Assets transport and filesystem providers. */
var ASSET_MAX_BYTE_LENGTH = 26214400;
/** Lowercase hexadecimal SHA-256 digest. */
var ASSET_CHECKSUM_PATTERN = /^[0-9a-f]{64}$/;
function assetVersionUrl(checksum, mimeType) {
	return `/uploaded-assets/sha256-${checksum}.${ASSET_EXTENSION_BY_TYPE[mimeType]}`;
}
/** Authoring references retain asset identity; release uses exact version URLs. */
function assetAuthoringUrl(assetId, versionId) {
	return `/uploaded-assets/asset-${assetId}` + (versionId === void 0 ? "" : "/sha256-" + versionId);
}
// src/assets/model/validate.ts
var RECORD_KEYS$2 = [
	"id",
	"revision",
	"createdAt",
	"updatedAt",
	"document"
];
var DOCUMENT_KEYS$2 = [
	"schemaVersion",
	"id",
	"fileName",
	"folderId",
	"note",
	"state",
	"currentVersionId",
	"versions"
];
var FILE_NAME_SEPARATOR_PATTERN = /[\\/]/u;
/** Exact own-key check used at every persisted object boundary. */
function exactKeys(value, keys) {
	return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function fail$1(code, message, path, foundSchemaVersion) {
	return {
		ok: false,
		issue: {
			code,
			message,
			...path === void 0 ? {} : { path },
			...foundSchemaVersion === void 0 ? {} : { foundSchemaVersion }
		}
	};
}
/** A canonical UTC ISO timestamp, matching the representation we persist. */
function isCanonicalAssetTimestamp(value) {
	if (typeof value !== "string") return false;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
function hasControlCharacter(value) {
	return Array.from(value).some((character) => {
		const codePoint = character.codePointAt(0);
		return codePoint <= 31 || codePoint >= 127 && codePoint <= 159;
	});
}
function isValidAssetType(value) {
	return typeof value === "string" && ASSET_TYPES.includes(value);
}
function isValidAssetFileName(value) {
	if (typeof value !== "string" || value.trim().length === 0) return false;
	if (Array.from(value).length > 255) return false;
	if (hasControlCharacter(value) || FILE_NAME_SEPARATOR_PATTERN.test(value)) return false;
	return true;
}
function isValidAssetByteLength(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 26214400;
}
function isValidAssetChecksum(value) {
	return typeof value === "string" && ASSET_CHECKSUM_PATTERN.test(value);
}
/** Validate one canonical Assets record without mutating or upgrading it. */
function validateAssetRecord(value) {
	if (!isPlainObject(value)) return fail$1("invalid-record", "Assets record must be a plain object.");
	if (!exactKeys(value, RECORD_KEYS$2)) return fail$1("invalid-record", "Assets record must contain exactly its canonical envelope fields.");
	if (!isJsonSafe(value)) return fail$1("not-json-safe", "Assets record must be JSON-safe.");
	if (!isSafeRecordId(value.id)) return fail$1("unsafe-id", "Assets id must be a safe record id.", "id");
	if (!isAssetRevision(value.revision)) return fail$1("invalid-record", "Assets revision must be a positive safe integer.");
	if (!isCanonicalAssetTimestamp(value.createdAt) || !isCanonicalAssetTimestamp(value.updatedAt)) return fail$1("invalid-timestamp", "Assets timestamps must be canonical ISO timestamps.");
	if (value.updatedAt < value.createdAt) return fail$1("invalid-timestamp-order", "updatedAt cannot precede createdAt.");
	if (isPlainObject(value.document) && typeof value.document.schemaVersion === "number" && value.document.schemaVersion > 1) return fail$1("future-schema", "Assets uses a newer schema version.", "document.schemaVersion", value.document.schemaVersion);
	if (!isPlainObject(value.document) || !exactKeys(value.document, DOCUMENT_KEYS$2)) return fail$1("malformed-document", "Assets document must contain exactly its canonical fields.");
	const document = value.document;
	if (document.schemaVersion !== 1) return fail$1("malformed-document", "Assets schema version is invalid.", "document.schemaVersion");
	if (!isSafeRecordId(document.id) || document.id !== value.id) return fail$1("id-mismatch", "Record id must match its safe document id.", "document.id");
	if (!isValidAssetFileName(document.fileName)) return fail$1("invalid-file-name", "Assets fileName must be a non-empty safe display name.", "document.fileName");
	if (document.folderId !== null && !isSafeRecordId(document.folderId)) return fail$1("malformed-document", "Assets folderId must be a logical id or null.");
	if (typeof document.note !== "string" || document.note.length > 1e4 || document.state !== "active" && document.state !== "trash") return fail$1("malformed-document", "Assets note or state is invalid.");
	if (!Array.isArray(document.versions) || document.versions.length === 0) return fail$1("malformed-document", "Assets requires an immutable version.");
	const ids = /* @__PURE__ */ new Set();
	for (const version of document.versions) {
		if (!isPlainObject(version) || !exactKeys(version, [
			"id",
			"mimeType",
			"byteLength",
			"checksum",
			"url",
			"createdAt"
		])) return fail$1("malformed-document", "Invalid immutable version fields.");
		if (!isValidAssetType(version.mimeType)) return fail$1("invalid-mime-type", "Invalid version MIME type.");
		if (!isValidAssetByteLength(version.byteLength) || version.byteLength === 0) return fail$1("invalid-byte-length", "Invalid version byte length.");
		if (!isValidAssetChecksum(version.checksum) || version.id !== version.checksum || ids.has(version.checksum)) return fail$1("invalid-checksum", "Invalid or duplicate version identity.");
		if (version.url !== assetVersionUrl(version.checksum, version.mimeType) || !isCanonicalAssetTimestamp(version.createdAt) || version.createdAt < value.createdAt || version.createdAt > value.updatedAt) return fail$1("malformed-document", "Invalid version URL or timestamp.");
		ids.add(version.checksum);
	}
	if (typeof document.currentVersionId !== "string" || !ids.has(document.currentVersionId)) return fail$1("malformed-document", "Current version must exist.");
	return {
		ok: true,
		value
	};
}
function isAssetRevision(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function assetPinKey(ref) {
	return JSON.stringify([
		ref.providerId,
		ref.assetId,
		ref.versionId
	]);
}
function validateAssetAssetRef(value) {
	return isPlainObject(value) && exactKeys(value, ["providerId", "assetId"]) && isSafeRecordId(value.providerId) && isSafeRecordId(value.assetId);
}
function validateAssetVersionRef(value) {
	return isPlainObject(value) && exactKeys(value, [
		"providerId",
		"assetId",
		"versionId"
	]) && validateAssetAssetRef({
		providerId: value.providerId,
		assetId: value.assetId
	}) && isValidAssetChecksum(value.versionId);
}
function validateAssetVersionPin(value, expected) {
	if (!isPlainObject(value) || !exactKeys(value, [
		"providerId",
		"assetId",
		"versionId",
		"checksum",
		"byteLength",
		"mimeType",
		"url"
	])) return false;
	const ref = {
		providerId: value.providerId,
		assetId: value.assetId,
		versionId: value.versionId
	};
	return validateAssetVersionRef(ref) && value.checksum === ref.versionId && isValidAssetType(value.mimeType) && isValidAssetByteLength(value.byteLength) && value.byteLength > 0 && value.url === assetVersionUrl(ref.versionId, value.mimeType) && (expected === void 0 || validateAssetVersionRef(expected) && assetPinKey(ref) === assetPinKey(expected));
}
function validateAssetFolder(value) {
	return isPlainObject(value) && exactKeys(value, [
		"id",
		"parentId",
		"name",
		"state",
		"revision",
		"createdAt",
		"updatedAt"
	]) && isSafeRecordId(value.id) && (value.parentId === null || isSafeRecordId(value.parentId)) && isValidAssetFileName(value.name) && value.name === value.name.trim() && (value.state === "active" || value.state === "trash") && isAssetRevision(value.revision) && isCanonicalAssetTimestamp(value.createdAt) && isCanonicalAssetTimestamp(value.updatedAt) && value.updatedAt >= value.createdAt;
}
/** Validates the complete logical graph, including trash. Active sibling names
* collide case-insensitively after NFC normalization. Trash keeps its parent;
* only empty folders may be trashed, and restore requires an active parent. */
function validateAssetSnapshot(value) {
	if (!isPlainObject(value) || !isJsonSafe(value) || !exactKeys(value, [
		"schemaVersion",
		"mutationToken",
		"records",
		"folders"
	]) || value.schemaVersion !== 1 || !isValidAssetChecksum(value.mutationToken) || !Array.isArray(value.records) || !Array.isArray(value.folders)) return false;
	if (!value.records.every((record) => validateAssetRecord(record).ok) || !value.folders.every(validateAssetFolder)) return false;
	const snapshot = value;
	const folders = new Map(snapshot.folders.map((folder) => [folder.id, folder]));
	if (folders.size !== snapshot.folders.length || new Set(snapshot.records.map((record) => record.id)).size !== snapshot.records.length) return false;
	const names = /* @__PURE__ */ new Set();
	for (const folder of snapshot.folders) {
		const visited = /* @__PURE__ */ new Set([folder.id]);
		let parentId = folder.parentId;
		while (parentId !== null) {
			const parent = folders.get(parentId);
			if (!parent || visited.has(parentId)) return false;
			if (folder.state === "active" && parent.state !== "active") return false;
			visited.add(parentId);
			parentId = parent.parentId;
		}
		if (folder.state === "active") {
			const key = JSON.stringify([folder.parentId, folder.name.normalize("NFC").toLowerCase()]);
			if (names.has(key)) return false;
			names.add(key);
		}
	}
	return snapshot.records.every(({ document }) => document.folderId === null || folders.has(document.folderId) && (document.state === "trash" || folders.get(document.folderId).state === "active"));
}
// src/assets/model/presentation.ts
function assetTypeLabel(mimeType) {
	const extension = assetKindForMime(mimeType)?.extension;
	return extension === "jpg" ? "JPEG" : (extension ?? mimeType.slice(mimeType.indexOf("/") + 1)).toUpperCase();
}
/** A display name may already contain an extension, including a stale one after replacement. */
function assetDownloadFileName(fileName, mimeType) {
	const extension = assetKindForMime(mimeType)?.extension;
	const safe = fileName.replace(/[\\/\u0000-\u001f\u007f]/g, "_").trim();
	if (!extension) return safe || "download";
	const knownExtensions = /* @__PURE__ */ new Set([...Object.values(ASSET_KINDS).map(({ extension }) => extension), "jpeg"]);
	const suffix = safe.slice(safe.lastIndexOf(".") + 1).toLowerCase();
	const stem = (safe.includes(".") && knownExtensions.has(suffix) ? safe.slice(0, safe.lastIndexOf(".")) : safe).replace(/\.+$/, "") || "download";
	return `${Array.from(stem).slice(0, 255 - extension.length - 1).join("")}.${extension}`;
}
function assetByteLabel(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
	return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
}
// src/assets/integration/download.ts
var PREFIX = "<!--zudo-asset-download:";
function assetDownloadMarkdown(use, resolved) {
	return `${PREFIX}${encodeURIComponent(JSON.stringify({
		use,
		...resolved ? { resolved } : {}
	}))}-->`;
}
function validResolved(value) {
	if (!value || typeof value !== "object" || Object.keys(value).sort().join(",") !== "byteLength,fileName,mimeType,url") return false;
	const item = value;
	return typeof item.url === "string" && ASSET_CHECKSUM_URL_PATTERN.test(item.url) && !!assetKindForMime(item.mimeType) && item.url === assetVersionUrl(item.url.slice(24).split(".")[0], item.mimeType) && isValidAssetFileName(item.fileName) && item.fileName === assetDownloadFileName(item.fileName, item.mimeType) && isValidAssetByteLength(item.byteLength);
}
function parseAssetDownloadBlock(source) {
	if (!source.startsWith(PREFIX) || !source.endsWith("-->")) return void 0;
	try {
		const value = JSON.parse(decodeURIComponent(source.slice(24, -3)));
		if (!value || typeof value !== "object" || !["use", "resolved,use"].includes(Object.keys(value).sort().join(",")) || !isContentAssetUse(value.use) || value.use.kind !== "download") return void 0;
		if ("resolved" in value && !validResolved(value.resolved)) return void 0;
		return value;
	} catch {
		return;
	}
}
/** Only standalone top-level blocks, never code fences, inline text or raw HTML attributes. */
function assetDownloadBlocks(source) {
	const blocks = [];
	if (!source.includes(PREFIX)) return blocks;
	parser.parse(source).iterate({ enter(node) {
		if (node.name !== "CommentBlock" || node.node.parent?.name !== "Document") return;
		const raw = source.slice(node.from, node.to).trimEnd();
		if (raw.startsWith(PREFIX)) blocks.push({
			from: node.from,
			to: node.from + raw.length,
			block: parseAssetDownloadBlock(raw)
		});
	} });
	return blocks;
}
function splitAssetDownloadMarkdown(source) {
	const parts = [];
	let offset = 0;
	for (const item of assetDownloadBlocks(source)) {
		if (!item.block) continue;
		if (item.from > offset) parts.push({ markdown: source.slice(offset, item.from) });
		parts.push({ block: item.block });
		offset = item.to;
	}
	if (offset < source.length || !parts.length) parts.push({ markdown: source.slice(offset) });
	if (parts.some((part) => "block" in part)) {
		const definitions = [];
		parser.parse(source).iterate({ enter(node) {
			if (node.name === "LinkReference") definitions.push(source.slice(node.from, node.to));
		} });
		if (definitions.length) {
			for (const part of parts) if ("markdown" in part && part.markdown.trim()) part.markdown = `${definitions.join("\n")}\n\n${part.markdown}`;
		}
	}
	return parts;
}
function downloadMarkdownProperty(definition, props) {
	if (definition.slots.length || definition.fields.length !== 1) return void 0;
	const field = definition.fields[0];
	return field.schema.type === "string" && field.editor.kind === "text" && field.editor.mode === "markdown-source" && typeof props[field.prop] === "string" ? field.prop : void 0;
}
function assetDownloadLabel(block) {
	return [
		block.use.label,
		block.resolved && block.use.showType ? assetTypeLabel(block.resolved.mimeType) : "",
		block.resolved && block.use.showSize ? assetByteLabel(block.resolved.byteLength) : ""
	].filter(Boolean).join(" · ");
}
// src/composer/source/generate-jsx.ts
var SIMPLE_STRING = /^[^\\"<>{}&\x00-\x1F\x7F]*$/;
var VALID_JSX_ATTR_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*(-[A-Za-z0-9_$]+)*$/;
function renderScalarAttr(name, value) {
	if (value === void 0) return null;
	if (value === null) return `${name}={null}`;
	switch (typeof value) {
		case "string": return SIMPLE_STRING.test(value) ? `${name}="${value}"` : `${name}={${JSON.stringify(value)}}`;
		case "number": return Number.isFinite(value) ? `${name}={${value}}` : null;
		case "boolean": return `${name}={${value}}`;
		case "object": return `${name}={${JSON.stringify(value)}}`;
		default: return null;
	}
}
function indentLines(lines, spaces) {
	const pad = " ".repeat(spaces);
	return lines.map((line) => line.length ? pad + line : line);
}
function planImports(componentIds, manifest, reserved) {
	const sorted = [...componentIds].sort((a, b) => {
		const sa = manifest.get(a).source;
		const sb = manifest.get(b).source;
		return sa.module.localeCompare(sb.module) || sa.exportName.localeCompare(sb.exportName) || a.localeCompare(b);
	});
	const used = new Set(reserved);
	const plan = /* @__PURE__ */ new Map();
	const byExportKey = /* @__PURE__ */ new Map();
	for (const componentId of sorted) {
		const src = manifest.get(componentId).source;
		const exportKey = `${src.exportKind}:${src.module}#${src.exportName}`;
		const shared = byExportKey.get(exportKey);
		if (shared) {
			plan.set(componentId, shared);
			continue;
		}
		let local = src.localName ?? src.exportName;
		if (used.has(local)) {
			let i = 2;
			while (used.has(`${local}_${i}`)) i += 1;
			local = `${local}_${i}`;
		}
		used.add(local);
		const importPlan = {
			componentId,
			module: src.module,
			exportKind: src.exportKind,
			exportName: src.exportName,
			localName: local
		};
		byExportKey.set(exportKey, importPlan);
		plan.set(componentId, importPlan);
	}
	return plan;
}
function buildImportLines(plans) {
	const byModule = /* @__PURE__ */ new Map();
	for (const plan of plans) {
		const group = byModule.get(plan.module) ?? { named: [] };
		if (plan.exportKind === "default") group.def = plan;
		else group.named.push(plan);
		byModule.set(plan.module, group);
	}
	const lines = [];
	for (const module of [...byModule.keys()].sort()) {
		const group = byModule.get(module);
		const parts = [];
		if (group.def) parts.push(group.def.localName);
		if (group.named.length) {
			const specs = [...group.named].sort((a, b) => a.exportName.localeCompare(b.exportName)).map((n) => n.exportName === n.localName ? n.exportName : `${n.exportName} as ${n.localName}`);
			parts.push(`{ ${specs.join(", ")} }`);
		}
		lines.push(`import ${parts.join(", ")} from "${module}";`);
	}
	return lines;
}
function toIdentifier(name, fallback) {
	const cleaned = name.replace(/[^A-Za-z0-9]/g, " ").trim();
	if (!cleaned) return fallback;
	const pascal = cleaned.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
	return /^[A-Za-z_]/.test(pascal) ? pascal : fallback;
}
/**
* Generate a deterministic zudo-react JSX module. See the file header for the full
* determinism/escaping contract.
*/
function generateJsx(document, manifest, options = {}) {
	const diagnostics = diagnoseDocument(document, manifest);
	if (!diagnostics.canExport) return {
		ok: false,
		blocked: true,
		code: "",
		diagnostics,
		imports: [],
		emittedNodeOrder: []
	};
	const inspectDownloads = (nodes) => {
		for (const node of nodes) {
			const definition = manifest.get(node.componentId);
			const props = {
				...definition?.defaults,
				...node.props
			};
			const property = definition && downloadMarkdownProperty(definition, props);
			if (definition?.fields.some((field) => field.editor.kind === "text" && field.editor.mode === "markdown-source" && typeof props[field.prop] === "string" && assetDownloadBlocks(String(props[field.prop])).some(({ block }) => property !== field.prop || !block || !block.resolved && !options.allowUnresolvedAssetDownloads))) {
				const prior = diagnostics.byId.get(node.id);
				diagnostics.byId.set(node.id, {
					nodeId: node.id,
					componentId: node.componentId,
					opaque: true,
					reasons: [...prior?.reasons ?? [], {
						code: "invalid-prop",
						message: "Resolve Assets downloads to exact versions before exporting this Markdown field."
					}]
				});
				if (!diagnostics.opaqueIds.includes(node.id)) diagnostics.opaqueIds.push(node.id);
				diagnostics.hasOpaque = true;
				diagnostics.canExport = false;
			}
			Object.values(node.slots).forEach(inspectDownloads);
		}
	};
	inspectDownloads(document.root);
	const componentName = toIdentifier(options.componentName ?? document.name ?? "Composition", "Composition");
	const componentExport = options.componentExport ?? "named";
	const linkedOutlet = options.linkedOutlet;
	if (!diagnostics.canExport) return {
		ok: false,
		blocked: true,
		code: "",
		diagnostics,
		imports: [],
		emittedNodeOrder: []
	};
	if (options.checkOnly) return {
		ok: true,
		blocked: false,
		code: "",
		diagnostics,
		imports: [],
		emittedNodeOrder: []
	};
	const usedComponentIds = /* @__PURE__ */ new Set();
	const emittedNodeOrder = [];
	const collect = (children) => {
		for (const node of children) {
			usedComponentIds.add(node.componentId);
			const entry = manifest.get(node.componentId);
			for (const slotId of orderedSlotIds(node, entry)) collect(node.slots[slotId] ?? []);
		}
	};
	collect(document.root);
	const reserved = /* @__PURE__ */ new Set([componentName, ...options.reservedIdentifiers ?? []]);
	if (linkedOutlet) reserved.add("CompositionOutlets");
	let downloadHandlerName = "__zudoAssetDownload";
	while (reserved.has(downloadHandlerName)) downloadHandlerName += "_";
	reserved.add(downloadHandlerName);
	let hasDownloads = false;
	const plan = planImports([...usedComponentIds], manifest, reserved);
	const uniqueImportPlans = [...new Set(plan.values())];
	const tagOf = (componentId) => plan.get(componentId).localName;
	const renderNode = (node, chunk = false) => {
		if (!chunk) emittedNodeOrder.push(node.id);
		const entry = manifest.get(node.componentId);
		const tag = tagOf(node.componentId);
		const markdownProp = downloadMarkdownProperty(entry, {
			...entry.defaults,
			...node.props
		});
		if (!chunk && markdownProp) {
			const parts = splitAssetDownloadMarkdown(String(node.props[markdownProp] ?? entry.defaults[markdownProp]));
			if (parts.some((part) => "block" in part)) return [
				"<>",
				...indentLines(parts.flatMap((part) => {
					if ("markdown" in part) return part.markdown.trim() ? renderNode({
						...node,
						props: {
							...node.props,
							[markdownProp]: part.markdown
						}
					}, true) : [];
					if (!part.block.resolved) return ["<span role=\"status\">Download unavailable</span>"];
					hasDownloads = true;
					return [`<a on:click={(event) => { void ${downloadHandlerName}(event, ${ASSET_MAX_BYTE_LENGTH}); }} ${renderScalarAttr("aria-label", assetDownloadLabel(part.block))} ${renderScalarAttr("href", part.block.resolved.url)} ${renderScalarAttr("download", part.block.resolved.fileName)}>{${JSON.stringify(assetDownloadLabel(part.block))}}</a>`];
				}), 2),
				"</>"
			];
		}
		const slotProps = new Set(entry.slots.map((s) => s.prop));
		const textChildProp = (entry.slots.some((s) => s.prop === "children") ? void 0 : entry.fields.find((f) => f.prop === "children" && f.editor.kind === "text"))?.prop;
		const emittedProps = /* @__PURE__ */ new Set();
		const scalarAttrs = [];
		const pushScalar = (prop) => {
			if (emittedProps.has(prop)) return;
			if (prop === textChildProp || slotProps.has(prop)) return;
			if (!(prop in node.props)) return;
			if (!VALID_JSX_ATTR_NAME.test(prop)) return;
			const attr = renderScalarAttr(prop, node.props[prop]);
			if (attr !== null) scalarAttrs.push(attr);
			emittedProps.add(prop);
		};
		for (const field of entry.fields) pushScalar(field.prop);
		for (const prop of Object.keys(node.props).sort()) pushScalar(prop);
		const namedAttrLines = [];
		const structuralChildBlocks = [];
		const slotNode = linkedOutlet?.target.parentId === node.id ? {
			...node,
			slots: {
				[linkedOutlet.target.slotId]: [],
				...node.slots
			}
		} : node;
		for (const slotId of orderedSlotIds(slotNode, entry)) {
			const slot = entry.slots.find((s) => s.id === slotId);
			if (!slot) continue;
			const children = node.slots[slotId] ?? [];
			const linkedOutletExpression = linkedOutlet !== void 0 && node.id === linkedOutlet.target.parentId && slotId === linkedOutlet.target.slotId ? `outlets[${JSON.stringify(linkedOutlet.id)}]` : void 0;
			if (slot.prop === "children") {
				if (linkedOutletExpression !== void 0) {
					structuralChildBlocks.push([`{${linkedOutletExpression}}`]);
					continue;
				}
				for (const child of children) structuralChildBlocks.push(renderNode(child));
			} else {
				if (linkedOutletExpression !== void 0) {
					namedAttrLines.push([`${slot.prop}={${linkedOutletExpression}}`]);
					continue;
				}
				if (children.length === 0) continue;
				namedAttrLines.push(renderNamedSlotAttr(slot.prop, children));
			}
		}
		const textChildValue = textChildProp !== void 0 && node.props[textChildProp] != null ? String(node.props[textChildProp]) : null;
		const textChildSource = textChildValue !== null ? `{${JSON.stringify(textChildValue)}}` : "";
		const attrBlocks = [...scalarAttrs.map((a) => [a]), ...namedAttrLines];
		const attrsMultiline = attrBlocks.some((a) => a.length > 1);
		const hasStructural = structuralChildBlocks.length > 0;
		if (!attrsMultiline) {
			const attrStr = attrBlocks.length ? " " + attrBlocks.map((a) => a[0]).join(" ") : "";
			if (hasStructural) return [
				`<${tag}${attrStr}>`,
				...structuralChildBlocks.flatMap((b) => indentLines(b, 2)),
				`</${tag}>`
			];
			if (textChildSource) return [`<${tag}${attrStr}>${textChildSource}</${tag}>`];
			return [`<${tag}${attrStr} />`];
		}
		const open = [`<${tag}`, ...attrBlocks.flatMap((a) => indentLines(a, 2))];
		if (hasStructural) return [
			...open,
			`>`,
			...structuralChildBlocks.flatMap((b) => indentLines(b, 2)),
			`</${tag}>`
		];
		if (textChildSource) return [...open, `>${textChildSource}</${tag}>`];
		return [...open, `/>`];
	};
	const renderNamedSlotAttr = (prop, children) => {
		if (children.length === 1) {
			const childLines = renderNode(children[0]);
			if (childLines.length === 1) return [`${prop}={${childLines[0]}}`];
			return [
				`${prop}={`,
				...indentLines(childLines, 2),
				`}`
			];
		}
		const inner = children.flatMap((c) => renderNode(c));
		return [
			`${prop}={`,
			`  <>`,
			...indentLines(inner, 4),
			`  </>`,
			`}`
		];
	};
	const rootBlocks = document.root.map((node) => renderNode(node));
	const importLines = buildImportLines(uniqueImportPlans);
	const body = rootBlocks.length === 0 ? ["    <></>"] : [
		"    <>",
		...rootBlocks.flatMap((b) => indentLines(b, 6)),
		"    </>"
	];
	const componentParameter = linkedOutlet ? `({ outlets = {} }: { outlets?: CompositionOutlets })` : "()";
	const exportPrefix = componentExport === "default" ? "export default " : componentExport === "named" ? "export " : "";
	return {
		ok: true,
		blocked: false,
		code: [
			...importLines.length ? [...importLines, ""] : [],
			...hasDownloads ? [`const ${downloadHandlerName}: (event: MouseEvent, maxBytes: number) => Promise<void> = ${downloadAsset.toString()};`, ""] : [],
			...linkedOutlet ? [
				"export type CompositionOutlets = {",
				`  ${JSON.stringify(linkedOutlet.id)}?: import("@takazudo/zfb/zudo-react").Child;`,
				"};",
				""
			] : [],
			`${exportPrefix}function ${componentName}${componentParameter} {`,
			"  return (",
			...body,
			"  );",
			"}",
			""
		].join("\n"),
		diagnostics,
		imports: uniqueImportPlans,
		emittedNodeOrder
	};
}
// src/composer/source/plan-linked-jsx.ts
function sameBinding(a, b) {
	return a.sourceRecordId === b.sourceRecordId && a.outletId === b.outletId;
}
function sameRecordSnapshot(a, b) {
	const canonicalize = (value) => {
		if (Array.isArray(value)) return value.map(canonicalize);
		if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([aKey], [bKey]) => aKey.localeCompare(bKey)).map(([key, child]) => [key, canonicalize(child)]));
		return value;
	};
	return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}
function dependency(code, message, extras = {}) {
	return {
		kind: "dependency",
		code,
		message,
		...extras
	};
}
function blocked(record, kind, diagnostic, moduleSpecifier) {
	return {
		status: "blocked",
		recordId: record.id,
		...moduleSpecifier === void 0 ? {} : { moduleSpecifier },
		kind,
		diagnostic
	};
}
function localComponentBlock(record, kind, generation, moduleSpecifier) {
	return blocked(record, kind, {
		kind: "local-components",
		generation
	}, moduleSpecifier);
}
function linkedResolutionMessage(status) {
	switch (status) {
		case "missing-template": return "The linked Global template is unavailable, so its consumer module cannot be generated.";
		case "missing-outlet": return "The linked Global template no longer exposes the selected outlet.";
		case "invalid-template": return "The linked Global template is invalid.";
		case "nested-template": return "Linked Global templates cannot be nested.";
		case "self-reference": return "A Composition cannot import itself as its Global template.";
		case "incompatible-local-root": return "The consumer local root does not fit the linked Global template outlet.";
	}
}
function moduleSpecifierFor(record, callback) {
	try {
		const value = callback(record.id);
		if (typeof value !== "string" || value.trim().length === 0) return {
			ok: false,
			diagnostic: dependency("invalid-module-specifier", `The module-specifier callback did not return a non-empty specifier for composition "${record.id}".`)
		};
		return {
			ok: true,
			value
		};
	} catch {
		return {
			ok: false,
			diagnostic: dependency("invalid-module-specifier", `The module-specifier callback failed for composition "${record.id}".`)
		};
	}
}
function standaloneModule(record, manifest, moduleSpecifier, options) {
	const generation = generateJsx(record.document, manifest, {
		...options,
		componentName: "Composition",
		componentExport: "default"
	});
	if (!generation.ok) return localComponentBlock(record, "standalone", generation, moduleSpecifier);
	return {
		status: "generated",
		recordId: record.id,
		moduleSpecifier,
		kind: "standalone",
		code: generation.code,
		generation
	};
}
function globalTemplateModule(record, manifest, moduleSpecifier, options) {
	const publication = record.document.publication;
	if (publication?.kind !== "global-template") return standaloneModule(record, manifest, moduleSpecifier, options);
	const generation = generateJsx(record.document, manifest, {
		...options,
		componentName: "Composition",
		componentExport: "default",
		linkedOutlet: publication.outlet
	});
	if (!generation.ok) return localComponentBlock(record, "global-template", generation, moduleSpecifier);
	if (generation.diagnostics.hasReuseIssues) return blocked(record, "global-template", dependency("invalid-source-template", "The published Global template no longer has a valid empty outlet target.", { outletId: publication.outlet.id }), moduleSpecifier);
	return {
		status: "generated",
		recordId: record.id,
		moduleSpecifier,
		kind: "global-template",
		code: generation.code,
		generation
	};
}
function linkedConsumerModule(record, manifest, moduleSpecifier, recordsById, sourcePlans, resolutions, sourceOutcomes, options) {
	const binding = record.document.binding;
	const resolution = resolutions?.get(record.id) ?? (sourceOutcomes ? resolveGlobalTemplateLoad(record, sourceOutcomes.get(binding.sourceRecordId) ?? {
		status: "not-found",
		id: binding.sourceRecordId
	}, manifest) : void 0);
	const dependencyFields = {
		sourceRecordId: binding.sourceRecordId,
		outletId: binding.outletId
	};
	if (!resolution) return blocked(record, "linked-consumer", dependency("missing-resolution", "The linked Composition has not been resolved before module planning.", dependencyFields), moduleSpecifier);
	if (resolution.status === "unbound" || !sameBinding(binding, resolution.binding)) return blocked(record, "linked-consumer", dependency("resolution-mismatch", "The resolved binding does not match the consumer's current binding.", {
		...dependencyFields,
		resolutionStatus: resolution.status
	}), moduleSpecifier);
	if (resolution.status !== "resolved") return blocked(record, "linked-consumer", dependency("resolution-failed", linkedResolutionMessage(resolution.status), {
		...dependencyFields,
		resolutionStatus: resolution.status
	}), moduleSpecifier);
	const source = recordsById.get(binding.sourceRecordId);
	if (!source) return blocked(record, "linked-consumer", dependency("missing-source-record", "The resolved source record was not included in this module-planning batch.", dependencyFields), moduleSpecifier);
	if (!sameRecordSnapshot(source, resolution.source)) return blocked(record, "linked-consumer", dependency("source-record-mismatch", "The source record changed after its binding was resolved; resolve it again before generating modules.", dependencyFields), moduleSpecifier);
	const sourcePlan = sourcePlans.get(source.id);
	if (!sourcePlan || sourcePlan.status !== "generated" || sourcePlan.kind !== "global-template") return blocked(record, "linked-consumer", dependency("source-module-blocked", "The linked source module is blocked, so no misleading local-only consumer module was generated.", dependencyFields), moduleSpecifier);
	const localGeneration = generateJsx(record.document, manifest, {
		...options,
		componentName: "LocalCompositionContent",
		componentExport: "none",
		reservedIdentifiers: [
			"Composition",
			"LinkedTemplate",
			"LocalCompositionContent"
		]
	});
	if (!localGeneration.ok) return localComponentBlock(record, "linked-consumer", localGeneration, moduleSpecifier);
	const sourceSpecifier = sourcePlan.moduleSpecifier;
	const code = [
		`import LinkedTemplate from ${JSON.stringify(sourceSpecifier)};`,
		"",
		localGeneration.code.trimEnd(),
		"",
		"export default function Composition() {",
		"  return (",
		"    <LinkedTemplate",
		"      outlets={{",
		`        ${JSON.stringify(resolution.outlet.id)}: <LocalCompositionContent />,`,
		"      }}",
		"    />",
		"  );",
		"}",
		""
	].join("\n");
	return {
		status: "generated",
		recordId: record.id,
		moduleSpecifier,
		kind: "linked-consumer",
		code,
		generation: localGeneration
	};
}
/**
* Produce a complete, provider-neutral module plan for an already-loaded
* closure. No record is loaded, saved, listed, or otherwise read through a
* provider here; callers own those operations before invoking this function.
*/
function planLinkedJsxModules(options) {
	const generation = {
		allowUnresolvedAssetDownloads: options.allowUnresolvedAssetDownloads,
		checkOnly: options.checkOnly
	};
	const recordsById = /* @__PURE__ */ new Map();
	const duplicateIds = /* @__PURE__ */ new Set();
	for (const record of options.records) if (recordsById.has(record.id)) duplicateIds.add(record.id);
	else recordsById.set(record.id, record);
	const specifiers = /* @__PURE__ */ new Map();
	const preflight = /* @__PURE__ */ new Map();
	for (const record of options.records) {
		if (duplicateIds.has(record.id)) {
			preflight.set(record.id, blocked(record, record.document.binding ? "linked-consumer" : record.document.publication?.kind === "global-template" ? "global-template" : "standalone", dependency("duplicate-record-id", `Composition "${record.id}" appears more than once in this module-planning batch.`)));
			continue;
		}
		const specifier = moduleSpecifierFor(record, options.moduleSpecifier);
		if (!specifier.ok) preflight.set(record.id, blocked(record, record.document.binding ? "linked-consumer" : record.document.publication?.kind === "global-template" ? "global-template" : "standalone", specifier.diagnostic));
		else specifiers.set(record.id, specifier.value);
	}
	const sourcePlans = /* @__PURE__ */ new Map();
	for (const record of options.records) {
		const existing = preflight.get(record.id);
		if (existing) {
			sourcePlans.set(record.id, existing);
			continue;
		}
		if (record.document.binding) continue;
		sourcePlans.set(record.id, globalTemplateModule(record, options.manifest, specifiers.get(record.id), generation));
	}
	const plans = new Map(sourcePlans);
	for (const record of options.records) {
		if (!record.document.binding) continue;
		const existing = preflight.get(record.id);
		plans.set(record.id, existing ?? linkedConsumerModule(record, options.manifest, specifiers.get(record.id), recordsById, sourcePlans, options.resolutions, options.sourceOutcomes, generation));
	}
	return {
		records: options.records.map((record) => plans.get(record.id)),
		byRecordId: new Map(plans)
	};
}
// src/mapping/model/types.ts
/** Shared evaluator/grammar contract: record metadata is never a writable Content field. */
var MAPPING_ENTRY_IDENTITY_CAPABILITY = {
	source: { kind: "entry-id" },
	targetKind: "text",
	transform: { kind: "identity" },
	readOnly: true
};
var MappingPersistenceError = class extends Error {
	operation;
	code;
	retryable;
	name = "MappingPersistenceError";
	constructor(operation, code, message, retryable, options) {
		super(message, options);
		this.operation = operation;
		this.code = code;
		this.retryable = retryable;
	}
	/**
	* Structured context the shared file-provider transport forwards verbatim.
	* `retryable` is not derivable from the code alone, so it has to cross the
	* wire rather than be re-guessed browser-side.
	*/
	get details() {
		return { retryable: this.retryable };
	}
};
var MAPPING_PROVIDERS = { filesystem: {
	id: "mapping-filesystem",
	label: "Project files"
} };
// src/mapping/model/validate.ts
var RECORD_KEYS$1 = [
	"id",
	"createdAt",
	"updatedAt",
	"document"
];
var DOCUMENT_KEYS$1 = [
	"schemaVersion",
	"id",
	"name",
	"contentModel",
	"composition",
	"mode",
	"bindings"
];
var BINDING_KEYS = [
	"id",
	"sourceFieldId",
	"projection",
	"target",
	"transform"
];
function fail(code, message, path, foundSchemaVersion) {
	return {
		ok: false,
		issue: {
			code,
			message,
			...path ? { path } : {},
			...foundSchemaVersion === void 0 ? {} : { foundSchemaVersion }
		}
	};
}
function exact(value, keys) {
	return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function timestamp(value) {
	if (typeof value !== "string") return false;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
function providerId(value) {
	return typeof value === "string" && value.length > 0 && value.length <= 128 && /^[a-z0-9][a-z0-9_-]*$/.test(value);
}
function ref$2(value) {
	return isPlainObject(value) && exact(value, ["providerId", "recordId"]) && providerId(value.providerId) && isSafeRecordId(value.recordId);
}
function mode(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if (value.kind === "single") return exact(value, ["kind"]);
	if (value.kind !== "collection" || !exact(value, ["kind", "query"]) || !isPlainObject(value.query)) return false;
	const query = value.query;
	const from = query.fromEnclosing;
	if (from !== void 0 && (!isPlainObject(from) || !exact(from, [
		"providerId",
		"modelId",
		"fieldId"
	]) || !providerId(from.providerId) || !isSafeRecordId(from.modelId) || !isSafeRecordId(from.fieldId))) return false;
	if (!exact(query, [
		"publication",
		"conditions",
		"sort",
		"pins",
		"limit",
		...from ? ["fromEnclosing"] : [],
		...query.excludeEnclosing === true ? ["excludeEnclosing"] : []
	]) || !["published-only", "include-drafts"].includes(String(query.publication)) || !Number.isInteger(query.limit) || Number(query.limit) < 1 || Number(query.limit) > 1e3) return false;
	if (!Array.isArray(query.conditions) || !query.conditions.every((item) => isPlainObject(item) && isSafeRecordId(item.fieldId) && [
		"equals",
		"not-equals",
		"contains",
		"exists",
		"refers-to-enclosing"
	].includes(String(item.operator)) && (["exists", "refers-to-enclosing"].includes(String(item.operator)) ? exact(item, ["fieldId", "operator"]) : exact(item, [
		"fieldId",
		"operator",
		"value"
	])))) return false;
	if (!Array.isArray(query.sort) || !query.sort.every((item) => isPlainObject(item) && exact(item, ["fieldId", "direction"]) && isSafeRecordId(item.fieldId) && ["asc", "desc"].includes(String(item.direction)))) return false;
	if (!Array.isArray(query.pins) || !query.pins.every((item) => isPlainObject(item) && exact(item, [
		"providerId",
		"modelId",
		"recordId"
	]) && providerId(item.providerId) && isSafeRecordId(item.modelId) && isSafeRecordId(item.recordId))) return false;
	if (query.excludeEnclosing && (from || query.pins.length)) return false;
	return !from || !query.sort.length && !query.pins.length;
}
function validateMappingTransform(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if (value.kind === "prefix") return exact(value, ["kind", "prefix"]) && typeof value.prefix === "string" && Array.from(value.prefix).length <= 80;
	return (value.kind === "identity" || value.kind === "date-medium" || value.kind === "truncate-160") && exact(value, ["kind"]);
}
function validateMappingSourceProjection(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if ([
		"value",
		"join-text",
		"asset-url",
		"asset-download",
		"reference-id",
		"route-link"
	].includes(value.kind)) return exact(value, ["kind"]);
	if (value.kind === "reference-slugs") return isSafeRecordId(value.fieldId) && exact(value, ["kind", "fieldId"]);
	if (value.kind === "reference-field") return isSafeRecordId(value.fieldId) && (exact(value, ["kind", "fieldId"]) || exact(value, [
		"kind",
		"fieldId",
		"image"
	]) && (value.image === "alt" || value.image === "url"));
	if (value.kind === "asset-text") return exact(value, ["kind", "field"]) && [
		"alt",
		"caption",
		"label",
		"title",
		"description"
	].includes(String(value.field));
	return value.kind === "object-field" && exact(value, ["kind", "fieldIds"]) && Array.isArray(value.fieldIds) && value.fieldIds.length > 0 && value.fieldIds.every(isSafeRecordId);
}
function validateMappingRecord(value) {
	if (!isPlainObject(value) || !exact(value, RECORD_KEYS$1)) return fail("invalid-record", "Mapping record must contain exactly its canonical envelope fields.");
	if (!isJsonSafe(value)) return fail("not-json-safe", "Mapping record must be JSON-safe.");
	if (!isSafeRecordId(value.id)) return fail("unsafe-id", "Mapping id must be a safe record id.", "id");
	if (!timestamp(value.createdAt) || !timestamp(value.updatedAt)) return fail("invalid-timestamp", "Mapping timestamps must be canonical ISO timestamps.");
	if (value.updatedAt < value.createdAt) return fail("invalid-timestamp-order", "updatedAt cannot precede createdAt.");
	if (isPlainObject(value.document) && typeof value.document.schemaVersion === "number" && value.document.schemaVersion > 2) return fail("future-schema", "Mapping uses a newer schema version.", "document.schemaVersion", value.document.schemaVersion);
	if (!isPlainObject(value.document) || !exact(value.document, DOCUMENT_KEYS$1)) return fail("malformed-document", "Mapping document must contain exactly its canonical fields.");
	const document = value.document;
	if (document.schemaVersion !== 2) return fail("malformed-document", "Mapping schema version is invalid.");
	if (!isSafeRecordId(document.id) || document.id !== value.id) return fail("id-mismatch", "Record id must match its safe document id.");
	if (typeof document.name !== "string" || !document.name.trim()) return fail("malformed-document", "Mapping name must be non-empty.", "document.name");
	if (!ref$2(document.contentModel)) return fail("invalid-ref", "Content-model reference is malformed.", "document.contentModel");
	if (!ref$2(document.composition)) return fail("invalid-ref", "Composition reference is malformed.", "document.composition");
	if (!mode(document.mode)) return fail("malformed-document", "Mapping mode/query is malformed.", "document.mode");
	if (!Array.isArray(document.bindings)) return fail("malformed-document", "Bindings must be an array.", "document.bindings");
	const ids = /* @__PURE__ */ new Set();
	for (let index = 0; index < document.bindings.length; index += 1) {
		const binding = document.bindings[index];
		const path = `document.bindings[${index}]`;
		if (!isPlainObject(binding) || !isSafeRecordId(binding.id)) return fail("invalid-binding", "Binding identity is malformed.", path);
		const identity = Object.hasOwn(binding, "source");
		if (identity ? !exact(binding, [
			"id",
			"source",
			"target",
			"transform"
		]) || !isPlainObject(binding.source) || !exact(binding.source, ["kind"]) || binding.source.kind !== "entry-id" : !exact(binding, BINDING_KEYS) || !isSafeRecordId(binding.sourceFieldId)) return fail("invalid-binding", "Binding must select exactly one field or entry identity source.", path);
		if (ids.has(binding.id)) return fail("duplicate-binding-id", `Duplicate binding id "${binding.id}".`, `${path}.id`);
		ids.add(binding.id);
		if (!isPlainObject(binding.target) || !exact(binding.target, ["nodeId", "prop"]) || typeof binding.target.nodeId !== "string" || !binding.target.nodeId || typeof binding.target.prop !== "string" || !binding.target.prop) return fail("invalid-binding", "Binding target is malformed.", `${path}.target`);
		if (!identity && !validateMappingSourceProjection(binding.projection)) return fail("invalid-binding", "Binding source projection is malformed.", `${path}.projection`);
		if (!validateMappingTransform(binding.transform) || identity && binding.transform.kind !== "identity") return fail("malformed-transform", "Binding transform is malformed.", `${path}.transform`);
	}
	return {
		ok: true,
		record: value
	};
}
// src/mapping/model/codec.ts
function decodeMappingRecord(raw) {
	const result = validateMappingRecord(raw);
	if (result.ok) return {
		status: "loaded",
		record: result.record
	};
	if (result.issue.code === "future-schema") return {
		status: "future-schema",
		foundSchemaVersion: result.issue.foundSchemaVersion ?? 3,
		raw
	};
	return {
		status: "invalid",
		issue: result.issue,
		raw
	};
}
// src/mapping/model/helpers.ts
function summarizeMapping(record) {
	return {
		id: record.id,
		name: record.document.name,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		bindingCount: record.document.bindings.length
	};
}
// src/mapping/resolver/compatibility.ts
function assertNever(value, axis) {
	throw new TypeError(`Unhandled ${axis} kind: ${String(value)}`);
}
function isStringProducingSource(kind) {
	switch (kind) {
		case "text":
		case "long-text":
		case "markdown":
		case "date":
		case "slug":
		case "color":
		case "url": return true;
		case "number":
		case "boolean": return false;
		case "choice":
		case "reference":
		case "reference-list":
		case "object":
		case "list":
		case "asset-use": return false;
		default: return assertNever(kind, "Content field");
	}
}
function isIdentityCompatible(source, target) {
	switch (target) {
		case "text": return isStringProducingSource(source);
		case "select": switch (source) {
			case "text":
			case "slug":
			case "choice": return true;
			case "long-text":
			case "markdown":
			case "number":
			case "boolean":
			case "date":
			case "color":
			case "url": return false;
			case "reference":
			case "reference-list":
			case "object":
			case "list":
			case "asset-use": return false;
			default: return assertNever(source, "Content field");
		}
		case "color": switch (source) {
			case "color": return true;
			case "text":
			case "long-text":
			case "markdown":
			case "number":
			case "boolean":
			case "date":
			case "slug":
			case "url": return false;
			case "choice":
			case "reference":
			case "reference-list":
			case "object":
			case "list":
			case "asset-use": return false;
			default: return assertNever(source, "Content field");
		}
		case "number": switch (source) {
			case "number": return true;
			case "text":
			case "long-text":
			case "markdown":
			case "boolean":
			case "date":
			case "slug":
			case "color":
			case "url": return false;
			case "choice":
			case "reference":
			case "reference-list":
			case "object":
			case "list":
			case "asset-use": return false;
			default: return assertNever(source, "Content field");
		}
		case "boolean": switch (source) {
			case "boolean": return true;
			case "text":
			case "long-text":
			case "markdown":
			case "number":
			case "date":
			case "slug":
			case "color":
			case "url": return false;
			case "choice":
			case "reference":
			case "reference-list":
			case "object":
			case "list":
			case "asset-use": return false;
			default: return assertNever(source, "Content field");
		}
		default: return assertNever(target, "component target");
	}
}
function isMappingCompatible(source, target, transform) {
	switch (transform.kind) {
		case "identity": return isIdentityCompatible(source, target);
		case "date-medium": return source === "date" && target === "text";
		case "truncate-160": return isStringProducingSource(source) && target === "text";
		case "prefix": return isStringProducingSource(source) && target === "text" && Array.from(transform.prefix).length <= 80;
	}
}
function isCanonicalDate(value) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = /* @__PURE__ */ new Date(`${value}T00:00:00.000Z`);
	return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function applyMappingTransform(value, transform) {
	if (![
		"string",
		"number",
		"boolean"
	].includes(typeof value)) throw new TypeError("Scalar mapping transforms do not accept structured Content values.");
	switch (transform.kind) {
		case "identity": return value;
		case "prefix": return transform.prefix + String(value);
		case "truncate-160": {
			const points = Array.from(String(value));
			return points.length > 160 ? `${points.slice(0, 160).join("")}…` : String(value);
		}
		case "date-medium": {
			const source = String(value);
			if (!isCanonicalDate(source)) throw new RangeError("date-medium requires a canonical calendar date.");
			const [year, month, day] = source.split("-");
			return `${[
				"Jan",
				"Feb",
				"Mar",
				"Apr",
				"May",
				"Jun",
				"Jul",
				"Aug",
				"Sep",
				"Oct",
				"Nov",
				"Dec"
			][Number(month) - 1]} ${Number(day)}, ${Number(year)}`;
		}
	}
}
// src/mapping/resolver/projections.ts
function resolveMappingProjectionDefinition(field, projection, referencedField) {
	if (!validateMappingSourceProjection(projection)) return {
		status: "invalid",
		message: "Source projection is malformed."
	};
	if (projection.kind === "reference-field") {
		if (field.kind !== "reference" || referencedField?.id !== projection.fieldId) return {
			status: "invalid",
			message: `Reference "${field.id}" cannot resolve field "${projection.fieldId}".`
		};
		if (projection.image && (referencedField.kind !== "asset-use" || referencedField.use !== "image")) return {
			status: "invalid",
			message: `Field "${projection.fieldId}" is not an image.`
		};
		if (!projection.image && ![
			"text",
			"long-text",
			"slug",
			"markdown",
			"url",
			"date",
			"number"
		].includes(referencedField.kind)) return {
			status: "invalid",
			message: `Field "${projection.fieldId}" requires a scalar or image projection.`
		};
		return resolveMappingProjectionDefinition(referencedField, leafProjection(projection));
	}
	if (projection.kind === "reference-slugs") return field.kind === "reference-list" && referencedField?.id === projection.fieldId && referencedField.kind === "slug" ? {
		status: "ready",
		kind: "text"
	} : {
		status: "invalid",
		message: `Reference list "${field.id}" must target a slug field "${projection.fieldId}".`
	};
	if (projection.kind === "join-text") return field.kind === "list" && field.item.kind === "text" ? {
		status: "ready",
		kind: "text"
	} : {
		status: "invalid",
		message: "join-text requires a list of text."
	};
	if (projection.kind === "value") return {
		status: "ready",
		kind: field.kind
	};
	if (projection.kind === "object-field") {
		let current = field;
		for (const fieldId of projection.fieldIds) current = current?.kind === "object" ? current.fields.find((candidate) => candidate.id === fieldId) : void 0;
		return current ? {
			status: "ready",
			kind: current.kind
		} : {
			status: "invalid",
			message: `Structured source projection ${JSON.stringify(projection.fieldIds)} is stale.`
		};
	}
	if (projection.kind === "asset-download") return field.kind === "asset-use" && field.use === "download" ? {
		status: "ready",
		kind: "markdown"
	} : {
		status: "invalid",
		message: "asset-download requires a download use."
	};
	if (projection.kind === "asset-url") return field.kind === "asset-use" ? {
		status: "ready",
		kind: "url"
	} : {
		status: "invalid",
		message: "asset-url requires an asset-use field."
	};
	if (projection.kind === "asset-text") return field.kind === "asset-use" && {
		image: ["alt", "caption"],
		link: ["label"],
		download: ["label"],
		card: ["title", "description"]
	}[field.use].includes(projection.field) ? {
		status: "ready",
		kind: "text"
	} : {
		status: "invalid",
		message: `asset-text ${projection.field} is unavailable for this field.`
	};
	return field.kind === "reference" ? {
		status: "ready",
		kind: "text"
	} : {
		status: "invalid",
		message: `${projection.kind} requires a reference field.`
	};
}
function leafProjection({ image }) {
	if (image === "url") return { kind: "asset-url" };
	if (image === "alt") return {
		kind: "asset-text",
		field: "alt"
	};
	return { kind: "value" };
}
/** Projects typed Content values without stringifying structured data. */
function projectContentValue(options) {
	const value = options.entry.values[options.field.id];
	const projection = options.projection;
	if (!validateMappingSourceProjection(projection)) return {
		status: "invalid",
		message: "Source projection is malformed."
	};
	if (value === void 0) return {
		status: "invalid",
		message: `Source field "${options.field.id}" has no value.`
	};
	if (!isValueValidForField(options.field, value)) return {
		status: "invalid",
		message: `Source field "${options.field.id}" has an invalid value.`
	};
	if (projection.kind === "join-text") return options.field.kind === "list" && options.field.item.kind === "text" && Array.isArray(value) ? {
		status: "projected",
		value: value.join(", ")
	} : {
		status: "invalid",
		message: "join-text requires a list of text."
	};
	if (projection.kind === "value") return {
		status: "projected",
		value
	};
	if (projection.kind === "asset-download") {
		const use = value;
		return options.field.kind === "asset-use" && use.kind === "download" ? {
			status: "projected",
			value: assetDownloadMarkdown(use)
		} : {
			status: "invalid",
			message: "asset-download requires a download use."
		};
	}
	if (projection.kind === "object-field") {
		let current = value;
		let fields = options.field.kind === "object" ? options.field.fields : void 0;
		for (const fieldId of projection.fieldIds) {
			const field = fields?.find((candidate) => candidate.id === fieldId);
			if (!field || current === null || Array.isArray(current) || typeof current !== "object") return {
				status: "invalid",
				message: `Structured field projection "${fieldId}" is stale.`
			};
			current = current[field.id];
			fields = field.kind === "object" ? field.fields : void 0;
		}
		return current === void 0 ? {
			status: "invalid",
			message: "Structured field projection has no value."
		} : {
			status: "projected",
			value: current
		};
	}
	if (projection.kind === "asset-url" || projection.kind === "asset-text") {
		if (options.field.kind !== "asset-use" || value === null || Array.isArray(value) || typeof value !== "object") return {
			status: "invalid",
			message: "Asset projection requires an asset-use value."
		};
		const asset = value;
		if (projection.kind === "asset-url") return {
			status: "projected",
			value: assetAuthoringUrl(asset.asset.assetId, asset.asset.versionId)
		};
		const text = projection.field in asset ? asset[projection.field] : void 0;
		return typeof text === "string" ? {
			status: "projected",
			value: text
		} : {
			status: "invalid",
			message: `Asset ${projection.field} is unavailable for this use.`
		};
	}
	if (options.field.kind !== "reference" && !(options.field.kind === "reference-list" && projection.kind === "reference-slugs")) return {
		status: "invalid",
		message: `${projection.kind} requires a reference field.`
	};
	const refs = Array.isArray(value) ? value : [value];
	const parsed = refs.filter((item) => item !== null && !Array.isArray(item) && typeof item === "object" && typeof item.providerId === "string" && typeof item.modelId === "string" && typeof item.recordId === "string");
	if (parsed.length !== refs.length) return {
		status: "invalid",
		message: "Reference projection requires provider-qualified reference values."
	};
	if (projection.kind === "reference-slugs") {
		const field = options.referencedField;
		const definition = resolveMappingProjectionDefinition(options.field, projection, field);
		if (definition.status === "invalid") return definition;
		const slugs = [];
		for (const ref of parsed) {
			const entry = options.references?.resolveEntry(ref);
			const slug = entry?.values[projection.fieldId];
			if (!entry || entry.id !== ref.recordId || entry.modelId !== ref.modelId || !options.references?.includeDrafts && entry.lifecycle !== "published" || !field || typeof slug !== "string" || !isValueValidForField(field, slug) || /\s/.test(slug)) return {
				status: "invalid",
				message: `Reference "${options.field.id}" to "${ref.recordId}" is missing, unpublished or has no valid slug "${projection.fieldId}".`
			};
			slugs.push(slug);
		}
		return {
			status: "projected",
			value: slugs.join(" ")
		};
	}
	if (projection.kind === "reference-field") {
		const field = options.referencedField;
		const definition = resolveMappingProjectionDefinition(options.field, projection, field);
		if (definition.status === "invalid") return definition;
		const ref = parsed[0];
		const entry = ref && options.references?.resolveEntry(ref);
		if (!ref || !entry || entry.id !== ref.recordId || entry.modelId !== ref.modelId || !field || !options.references?.includeDrafts && entry.lifecycle !== "published") return {
			status: "invalid",
			message: `Reference "${options.field.id}" to "${ref?.recordId}" is missing, unpublished or of the wrong type for "${projection.fieldId}".`
		};
		return projectContentValue({
			field,
			entry,
			providerId: ref.providerId,
			projection: leafProjection(projection)
		});
	}
	if (projection.kind === "reference-id") return parsed.length === 1 ? {
		status: "projected",
		value: parsed[0].recordId
	} : {
		status: "invalid",
		message: "reference-id requires one reference."
	};
	if (!options.routeResolver) return {
		status: "route-context-unavailable",
		message: "Route-link projection requires a route resolver."
	};
	if (parsed.length !== 1) return {
		status: "route-context-ambiguous",
		message: "Route-link projection requires exactly one reference."
	};
	const resolved = options.routeResolver.resolve(parsed[0]);
	return resolved.status === "resolved" ? {
		status: "projected",
		value: resolved.href
	} : {
		status: resolved.status === "ambiguous" ? "route-context-ambiguous" : "route-context-unavailable",
		message: `Route context is ${resolved.status}.`
	};
}
// src/mapping/resolver/targets.ts
function isStructuredField(field) {
	return "items" in field.schema || "fields" in field.schema;
}
function scalarTarget(node, component, field) {
	const base = {
		target: {
			nodeId: node.id,
			prop: field.prop
		},
		nodeLabel: `${component.title} (${node.id})`,
		componentId: component.id,
		componentVersion: component.schemaVersion,
		componentLabel: component.title,
		fieldLabel: field.label,
		required: field.required ?? false
	};
	if ("enum" in field.schema) return {
		...base,
		kind: field.editor.kind,
		options: field.schema.enum
	};
	return {
		...base,
		kind: field.editor.kind
	};
}
function discoverMappingTargets(document, manifest) {
	const targets = [];
	const unsupportedStructuredTargets = [];
	const diagnostics = [];
	const visit = (node) => {
		const component = manifest.get(node.componentId);
		if (!component) diagnostics.push({
			code: "component-missing",
			nodeId: node.id,
			message: `Component "${node.componentId}" is unavailable for node "${node.id}".`
		});
		else if (component.schemaVersion !== node.componentVersion) diagnostics.push({
			code: "component-version-mismatch",
			nodeId: node.id,
			message: `Node "${node.id}" uses ${node.componentId} v${node.componentVersion}, but the manifest provides v${component.schemaVersion}.`
		});
		else for (const field of component.fields) if (isStructuredField(field)) unsupportedStructuredTargets.push({
			target: {
				nodeId: node.id,
				prop: field.prop
			},
			nodeLabel: `${component.title} (${node.id})`,
			fieldLabel: field.label,
			message: `Structured component field "${node.id}.${field.prop}" cannot be used as a scalar mapping target.`
		});
		else targets.push(scalarTarget(node, component, field));
		for (const children of Object.values(node.slots)) for (const child of children) visit(child);
	};
	for (const node of document.root) visit(node);
	return {
		targets,
		unsupportedStructuredTargets,
		diagnostics
	};
}
// src/mapping/resolver/resolver.ts
function targetKey(target) {
	return `${target.nodeId}\u0000${target.prop}`;
}
async function resolveMappingDefinition(mapping, catalogs, manifest) {
	const diagnostics = [];
	const [content, composition] = await Promise.all([catalogs.content.resolveModel(mapping.document.contentModel), catalogs.compositions.resolve(mapping.document.composition)]);
	if (content.status !== "resolved") diagnostics.push({
		scope: "definition",
		severity: "blocking",
		code: content.status === "not-found" ? "content-model-not-found" : content.status === "provider-error" ? "content-provider-error" : "content-model-invalid",
		message: content.status === "not-found" ? "The referenced Content model was not found." : content.reason
	});
	if (composition.status !== "resolved") diagnostics.push({
		scope: "definition",
		severity: "blocking",
		code: composition.status === "not-found" ? "composition-not-found" : composition.status === "provider-error" ? "composition-provider-error" : "composition-invalid",
		message: composition.status === "not-found" ? "The referenced Composition was not found." : composition.reason
	});
	if (content.status !== "resolved" || composition.status !== "resolved") return {
		status: "blocked",
		mapping,
		targets: [],
		bindings: [],
		diagnostics,
		...content.status === "resolved" ? { contentModel: content.record } : {},
		...composition.status === "resolved" ? { composition: composition.record } : {}
	};
	const discovery = discoverMappingTargets(composition.record.document, manifest);
	for (const issue of discovery.diagnostics) diagnostics.push({
		scope: "definition",
		severity: "blocking",
		code: issue.code,
		message: issue.message,
		target: {
			nodeId: issue.nodeId,
			prop: ""
		}
	});
	const sourceById = new Map(content.record.document.fields.map((field) => [field.id, field]));
	const targetByKey = new Map(discovery.targets.map((target) => [targetKey(target.target), target]));
	const structuredTargetByKey = new Map(discovery.unsupportedStructuredTargets.map((target) => [targetKey(target.target), target]));
	const seenTargets = /* @__PURE__ */ new Set();
	const bindings = [];
	for (const binding of mapping.document.bindings) {
		const source = binding.source ? void 0 : sourceById.get(binding.sourceFieldId);
		const key = targetKey(binding.target);
		const target = targetByKey.get(key);
		if (!binding.source && !source) diagnostics.push({
			scope: "definition",
			severity: "blocking",
			code: "source-field-missing",
			bindingId: binding.id,
			sourceFieldId: binding.sourceFieldId,
			message: `Source field "${binding.sourceFieldId}" no longer exists.`
		});
		if (seenTargets.has(key)) diagnostics.push({
			scope: "definition",
			severity: "blocking",
			code: "duplicate-target",
			bindingId: binding.id,
			target: binding.target,
			message: `Target "${binding.target.nodeId}.${binding.target.prop}" is bound more than once.`
		});
		else seenTargets.add(key);
		if (!target) {
			const nodeExists = findNode(composition.record.document.root, binding.target.nodeId);
			const structuredTarget = structuredTargetByKey.get(key);
			diagnostics.push({
				scope: "definition",
				severity: "blocking",
				code: structuredTarget ? "structured-target-unsupported" : nodeExists ? "target-field-missing" : "target-node-missing",
				bindingId: binding.id,
				target: binding.target,
				message: structuredTarget?.message ?? (nodeExists ? `Target field "${binding.target.prop}" no longer exists on node "${binding.target.nodeId}".` : `Target node "${binding.target.nodeId}" no longer exists.`)
			});
		}
		if (binding.source) {
			if (binding.transform.kind !== MAPPING_ENTRY_IDENTITY_CAPABILITY.transform.kind) diagnostics.push({
				scope: "definition",
				severity: "blocking",
				code: "invalid-transform-config",
				bindingId: binding.id,
				message: "Entry identity supports only the identity transform."
			});
			else if (target && target.kind !== MAPPING_ENTRY_IDENTITY_CAPABILITY.targetKind) diagnostics.push({
				scope: "definition",
				severity: "blocking",
				code: "incompatible-binding",
				bindingId: binding.id,
				target: binding.target,
				message: "Entry identity supports only scalar text targets."
			});
			else if (target && !seenTargets.has(`accepted:${key}`)) {
				bindings.push({
					binding,
					source: null,
					target
				});
				seenTargets.add(`accepted:${key}`);
			}
			continue;
		}
		const projectionSpec = binding.projection;
		const followsReference = projectionSpec.kind === "reference-field" || projectionSpec.kind === "reference-slugs";
		const referenced = followsReference && (source?.kind === "reference" || source?.kind === "reference-list") ? await catalogs.content.resolveModel(source.target) : void 0;
		const referencedField = referenced?.status === "resolved" && followsReference ? referenced.record.document.fields.find(({ id }) => id === projectionSpec.fieldId) : void 0;
		const projection = source ? resolveMappingProjectionDefinition(source, projectionSpec, referencedField) : void 0;
		if (projection?.status === "invalid") diagnostics.push({
			scope: "definition",
			severity: "blocking",
			code: "source-projection-invalid",
			bindingId: binding.id,
			sourceFieldId: source?.id,
			message: projection.message
		});
		if (!validateMappingTransform(binding.transform)) diagnostics.push({
			scope: "definition",
			severity: "blocking",
			code: "invalid-transform-config",
			bindingId: binding.id,
			message: `Binding "${binding.id}" has an invalid transform configuration.`
		});
		else if (projection?.status === "ready" && target && !isMappingCompatible(projection.kind, target.kind, binding.transform)) diagnostics.push({
			scope: "definition",
			severity: "blocking",
			code: "incompatible-binding",
			bindingId: binding.id,
			sourceFieldId: source?.id,
			target: binding.target,
			message: `${projection.kind} cannot map to ${target.kind} with ${binding.transform.kind}.`
		});
		else if (source && target && projection?.status === "ready" && !seenTargets.has(`accepted:${key}`)) {
			bindings.push({
				binding,
				source,
				target,
				...referencedField && { referencedField }
			});
			seenTargets.add(`accepted:${key}`);
		}
	}
	return {
		status: diagnostics.length ? "blocked" : "ready",
		mapping,
		contentModel: content.record,
		composition: composition.record,
		targets: discovery.targets,
		bindings,
		diagnostics
	};
}
function findNode(nodes, id) {
	for (const node of nodes) {
		if (node.id === id) return node;
		for (const children of Object.values(node.slots)) {
			const found = findNode(children, id);
			if (found) return found;
		}
	}
}
/**
* Evaluates transient Entry data against an already-resolved Mapping.
*
* Resolution may involve provider I/O, while evaluation is deliberately pure
* and synchronous so authoring surfaces can render every current draft
* revision without rereading either Content or Mapping storage.
*/
function evaluateResolvedMapping(definition, entry, options = {}) {
	const mapping = definition.mapping;
	const document = definition.composition ? copyJson(definition.composition.document) : void 0;
	if (definition.status === "blocked" || !document) return {
		status: "blocked",
		...document ? { document } : {},
		definitionDiagnostics: definition.diagnostics,
		entryDiagnostics: [],
		appliedBindings: [],
		appliedBindingCount: 0,
		unchangedStaticCount: mapping.document.bindings.length
	};
	const entryDiagnostics = [];
	const appliedBindings = [];
	if (!definition.contentModel || entry.modelId !== definition.contentModel.id) return {
		status: "blocked",
		document,
		definitionDiagnostics: definition.diagnostics,
		entryDiagnostics: [{
			scope: "entry",
			severity: "blocking",
			code: "entry-model-mismatch",
			entryId: entry.id,
			message: `Entry "${entry.id}" belongs to Content model "${entry.modelId}", not "${definition.contentModel?.id ?? "unresolved"}".`
		}],
		appliedBindings,
		appliedBindingCount: 0,
		unchangedStaticCount: mapping.document.bindings.length
	};
	for (const resolved of definition.bindings) {
		if (!resolved.source) {
			const { binding, target } = resolved;
			if (!isSafeRecordId(entry.id)) {
				entryDiagnostics.push({
					scope: "entry",
					severity: "blocking",
					code: "invalid-source-value",
					entryId: entry.id,
					bindingId: binding.id,
					target: binding.target,
					message: "Selected Entry identity must be a safe record ID."
				});
				continue;
			}
			const node = findNode(document.root, target.target.nodeId);
			if (node) {
				node.props[target.target.prop] = entry.id;
				appliedBindings.push({
					bindingId: binding.id,
					source: {
						kind: "entry-id",
						providerId: mapping.document.contentModel.providerId,
						modelId: entry.modelId,
						recordId: entry.id
					},
					target: { ...target.target },
					value: entry.id
				});
			}
			continue;
		}
		const { binding, source, target } = resolved;
		const value = entry.values[source.id];
		if (value === void 0 || typeof value === "string" && value.trim().length === 0) {
			const blocking = source.required;
			entryDiagnostics.push({
				scope: "entry",
				severity: blocking ? "blocking" : "nonblocking",
				code: blocking ? "required-value-missing" : "optional-value-missing",
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: `${blocking ? "Required" : "Optional"} source field "${source.label}" has no value; the static target value is unchanged.`
			});
			continue;
		}
		if (source.kind === "date" && typeof value === "string" && !isCanonicalDate(value)) {
			entryDiagnostics.push({
				scope: "entry",
				severity: "blocking",
				code: "invalid-canonical-date",
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: `Source date for "${source.label}" is not canonical YYYY-MM-DD.`
			});
			continue;
		}
		if (!isValueValidForField(source, value)) {
			entryDiagnostics.push({
				scope: "entry",
				severity: "blocking",
				code: "invalid-source-value",
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: `Source value for "${source.label}" does not match ${source.kind}.`
			});
			continue;
		}
		const projected = projectContentValue({
			field: source,
			entry,
			referencedField: resolved.referencedField,
			references: options.references,
			projection: binding.projection,
			providerId: mapping.document.contentModel.providerId,
			...options.routeResolver ? { routeResolver: options.routeResolver } : {}
		});
		if (projected.status !== "projected") {
			entryDiagnostics.push({
				scope: "entry",
				severity: "blocking",
				code: projected.status === "invalid" ? "source-projection-invalid" : projected.status,
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: projected.message
			});
			continue;
		}
		const projection = resolveMappingProjectionDefinition(source, binding.projection, resolved.referencedField);
		if (projection.status === "ready" && projection.kind === "date" && typeof projected.value === "string" && !isCanonicalDate(projected.value)) {
			entryDiagnostics.push({
				scope: "entry",
				severity: "blocking",
				code: "invalid-canonical-date",
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: `Source date for "${source.label}" is not canonical YYYY-MM-DD.`
			});
			continue;
		}
		const transformed = applyMappingTransform(projected.value, binding.transform);
		if (target.kind === "select" && !target.options?.includes(transformed)) {
			entryDiagnostics.push({
				scope: "entry",
				severity: "blocking",
				code: "select-option-invalid",
				entryId: entry.id,
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: binding.target,
				message: `Value "${String(transformed)}" is not a current option for "${target.fieldLabel}".`
			});
			continue;
		}
		const node = findNode(document.root, target.target.nodeId);
		if (node) {
			node.props[target.target.prop] = transformed;
			appliedBindings.push({
				bindingId: binding.id,
				sourceFieldId: source.id,
				target: { ...target.target },
				value: transformed
			});
		}
	}
	if (options.unfinished) for (const item of entryDiagnostics) item.severity = "nonblocking";
	return {
		status: entryDiagnostics.some((item) => item.severity === "blocking") ? "blocked" : "ready",
		document,
		definitionDiagnostics: definition.diagnostics,
		entryDiagnostics,
		appliedBindings,
		appliedBindingCount: appliedBindings.length,
		unchangedStaticCount: mapping.document.bindings.length - appliedBindings.length
	};
}
// src/site-project/model/canonical.ts
var isHighSurrogate = (unit) => unit >= 55296 && unit <= 56319;
var isLowSurrogate = (unit) => unit >= 56320 && unit <= 57343;
/** Locale-independent lexicographic comparison by Unicode code point. */
function compareUnicodeCodePoints(left, right) {
	const length = Math.min(left.length, right.length);
	let index = 0;
	while (index < length && left.charCodeAt(index) === right.charCodeAt(index)) index += 1;
	if (index === length) return Math.sign(left.length - right.length);
	const start = index > 0 && isHighSurrogate(left.charCodeAt(index - 1)) && (isLowSurrogate(left.charCodeAt(index)) || isLowSurrogate(right.charCodeAt(index))) ? index - 1 : index;
	return left.codePointAt(start) < right.codePointAt(start) ? -1 : 1;
}
function compareById$3(left, right) {
	return compareUnicodeCodePoints(left.id, right.id);
}
/** Sort only set-like provider/record collections; authored tree/field order remains semantic. */
function canonicalizeSiteProject(project) {
	const copy = copyJson(project);
	copy.providers.compositions.sort(compareById$3);
	for (const provider of copy.providers.compositions) provider.records.sort(compareById$3);
	copy.providers.content.sort(compareById$3);
	for (const provider of copy.providers.content) {
		provider.models.sort(compareById$3);
		provider.entries.sort(compareById$3);
	}
	copy.providers.mappings.sort(compareById$3);
	for (const provider of copy.providers.mappings) provider.records.sort(compareById$3);
	copy.providers.sitemaps.sort(compareById$3);
	for (const provider of copy.providers.sitemaps) provider.records.sort(compareById$3);
	copy.collectionAttachments.sort((left, right) => left.order - right.order || compareUnicodeCodePoints(left.id, right.id));
	return copy;
}
// src/mapping/resolver/collection.ts
function scalar(value) {
	return value === null || [
		"string",
		"number",
		"boolean",
		"undefined"
	].includes(typeof value) ? value : void 0;
}
function compareValues(left, right) {
	const a = scalar(left);
	const b = scalar(right);
	if (a === b) return 0;
	if (a === void 0) return 1;
	if (b === void 0) return -1;
	if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
	if (typeof a === "boolean" && typeof b === "boolean") return a ? 1 : -1;
	return compareUnicodeCodePoints(String(a), String(b));
}
function canonicalJson$1(value) {
	if (value === void 0) return "undefined";
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson$1).join(",")}]`;
	const object = value;
	return `{${Object.keys(object).sort(compareUnicodeCodePoints).map((key) => `${JSON.stringify(key)}:${canonicalJson$1(object[key])}`).join(",")}}`;
}
/**
* The query as a list runs it where it stands: `refers-to-enclosing` asks for
* the nearest Entry of the type its field refers to. Without one the condition
* stays as it is, and evaluating it reports that.
*/
function queryInside(query, model, enclosing) {
	return {
		...query,
		conditions: query.conditions.map((condition) => {
			const field = model.document.fields.find(({ id }) => id === condition.fieldId);
			if (condition.operator !== "refers-to-enclosing" || field?.kind !== "reference" && field?.kind !== "reference-list") return condition;
			const found = enclosing.find(({ providerId, modelId }) => providerId === field.target.providerId && modelId === field.target.recordId);
			if (!found) return condition;
			const { providerId, modelId, recordId } = found;
			return {
				fieldId: field.id,
				operator: field.kind === "reference" ? "equals" : "contains",
				value: {
					providerId,
					modelId,
					recordId
				}
			};
		})
	};
}
function conditionMatches(value, condition) {
	if (condition.operator === "refers-to-enclosing") return false;
	if (condition.operator === "exists") return value !== void 0 && value !== null && !(typeof value === "string" && value.trim() === "");
	if (condition.operator === "contains") {
		if (typeof value === "string" && typeof condition.value === "string") return value.includes(condition.value);
		if (Array.isArray(value)) return value.some((item) => canonicalJson$1(item) === canonicalJson$1(condition.value));
		return false;
	}
	const equal = canonicalJson$1(value) === canonicalJson$1(condition.value);
	return condition.operator === "equals" ? equal : !equal;
}
function eligible(entry, query) {
	return query.publication === "include-drafts" || entry.lifecycle === "published";
}
/** Pure deterministic query evaluation; provider reads belong to the caller. */
function evaluateCollectionQuery(options) {
	const { model, providerId } = options;
	const query = queryInside(options.query, model, options.enclosing ?? []);
	const diagnostics = [];
	if (model.document.kind !== "collection") diagnostics.push({
		code: "collection-required",
		severity: "blocking",
		message: `Content model "${model.id}" is not a collection.`
	});
	const fields = new Map(model.document.fields.map((field) => [field.id, field]));
	for (const item of [...query.conditions, ...query.sort]) if (!fields.has(item.fieldId)) diagnostics.push({
		code: "stale-query-field",
		severity: "blocking",
		fieldId: item.fieldId,
		message: `Query field "${item.fieldId}" no longer exists.`
	});
	for (const sort of query.sort) {
		const field = fields.get(sort.fieldId);
		if (field && !isScalarQueryField(field)) diagnostics.push({
			code: "unsupported-query-field",
			severity: "blocking",
			fieldId: field.id,
			message: `Field "${field.label}" cannot be used for deterministic sorting.`
		});
	}
	for (const condition of query.conditions) {
		const field = fields.get(condition.fieldId);
		if (condition.operator === "refers-to-enclosing") {
			if (field?.kind === "reference" || field?.kind === "reference-list") diagnostics.push({
				code: "enclosing-entry-missing",
				severity: "blocking",
				fieldId: field.id,
				message: `The list stands in no Entry that field "${field.label}" can refer to.`
			});
			else if (field) diagnostics.push({
				code: "unsupported-query-field",
				severity: "blocking",
				fieldId: field.id,
				message: `Field "${field.label}" is no reference, so it cannot name the enclosing Entry.`
			});
			continue;
		}
		const conditionField = condition.operator !== "contains" ? field : field?.kind === "list" ? field.item : field?.kind === "reference-list" ? {
			kind: "reference",
			target: field.target
		} : field;
		const supported = !field || condition.operator !== "contains" || field.kind === "list" || field.kind === "reference-list" || [
			"text",
			"long-text",
			"markdown",
			"slug",
			"url"
		].includes(field.kind);
		if (field && !supported) diagnostics.push({
			code: "unsupported-query-field",
			severity: "blocking",
			fieldId: field.id,
			message: `Field "${field.label}" does not support the contains operator.`
		});
		else if (field && conditionField && condition.operator !== "exists" && !isValueValidForField(conditionField, condition.value)) diagnostics.push({
			code: "invalid-condition-value",
			severity: "blocking",
			fieldId: field.id,
			message: `Condition value does not match field "${field.label}".`
		});
	}
	if (diagnostics.some((item) => item.severity === "blocking")) return {
		status: "blocked",
		entries: [],
		diagnostics
	};
	const excluded = query.excludeEnclosing ? options.enclosing?.find((ref) => ref.providerId === providerId && ref.modelId === model.id) : void 0;
	if (query.excludeEnclosing && !excluded) return {
		status: "blocked",
		entries: [],
		diagnostics: [{
			code: "enclosing-entry-missing",
			severity: "blocking",
			message: "The list needs an enclosing Entry of the same type to exclude."
		}]
	};
	const allEntriesById = new Map(options.entries.map((entry) => [entry.id, entry]));
	const all = options.entries.filter((entry) => entry.modelId === model.id);
	const byId = new Map(all.map((entry) => [entry.id, entry]));
	const from = query.fromEnclosing;
	if (from) {
		const blocked = (message) => ({
			status: "blocked",
			entries: [],
			diagnostics: [{
				code: "invalid-condition-value",
				severity: "blocking",
				fieldId: from.fieldId,
				message
			}]
		});
		const nearest = options.enclosing?.find((ref) => ref.providerId === from.providerId && ref.modelId === from.modelId);
		const owner = nearest && options.owner?.(nearest);
		if (!owner || owner.record.id !== nearest?.recordId || owner.record.modelId !== from.modelId || owner.model.id !== from.modelId) return {
			status: "blocked",
			entries: [],
			diagnostics: [{
				code: "enclosing-entry-missing",
				severity: "blocking",
				fieldId: from.fieldId,
				message: `No enclosing Entry supplies "${from.fieldId}".`
			}]
		};
		const field = owner.model.document.fields.find((candidate) => candidate.id === from.fieldId);
		if (field?.kind !== "reference-list" && field?.kind !== "reference" || field.target.providerId !== providerId || field.target.recordId !== model.id) return blocked(`Field "${from.fieldId}" must refer to ${providerId}/${model.id}.`);
		const value = owner.record.values[field.id];
		if (value === void 0 && (!field.required || options.unfinished)) return {
			status: "ready",
			entries: [],
			diagnostics
		};
		if (!isValueValidForField(field, value)) return blocked(`Invalid references in "${field.id}".`);
		const named = Array.isArray(value) ? value : [value];
		const selected = [];
		for (const { recordId } of named) {
			const entry = byId.get(recordId);
			if (options.unfinished && (!entry || !eligible(entry, query))) continue;
			if (!entry || !eligible(entry, query)) return blocked(`Field "${field.id}" names a missing, unpublished or wrongly typed Entry "${recordId}".`);
			if (query.conditions.every((condition) => conditionMatches(entry.values[condition.fieldId], condition))) selected.push(entry);
		}
		return {
			status: "ready",
			entries: selected.slice(0, query.limit),
			diagnostics
		};
	}
	const pinned = [];
	const seen = /* @__PURE__ */ new Set();
	for (const pin of query.pins) {
		if (pin.providerId !== providerId) {
			diagnostics.push({
				code: "pin-provider-mismatch",
				severity: "blocking",
				entryId: pin.recordId,
				message: `Pinned Entry "${pin.recordId}" belongs to another provider.`
			});
			continue;
		}
		if (pin.modelId !== model.id) {
			diagnostics.push({
				code: "pin-model-mismatch",
				severity: "blocking",
				entryId: pin.recordId,
				message: `Pinned Entry "${pin.recordId}" belongs to another model.`
			});
			continue;
		}
		const entry = byId.get(pin.recordId);
		if (!entry) {
			const existing = allEntriesById.get(pin.recordId);
			diagnostics.push({
				code: existing ? "pin-model-mismatch" : "pin-not-found",
				severity: "blocking",
				entryId: pin.recordId,
				message: existing ? `Pinned Entry "${pin.recordId}" belongs to another model.` : `Pinned Entry "${pin.recordId}" was not found.`
			});
			continue;
		}
		if (!eligible(entry, query)) {
			diagnostics.push({
				code: "pin-ineligible",
				severity: "blocking",
				entryId: entry.id,
				message: `Pinned Entry "${entry.id}" is not eligible for the publication policy.`
			});
			continue;
		}
		if (!seen.has(entry.id)) {
			seen.add(entry.id);
			pinned.push(entry);
		}
	}
	if (diagnostics.some((item) => item.severity === "blocking")) return {
		status: "blocked",
		entries: [],
		diagnostics
	};
	const matched = all.filter((entry) => entry.id !== excluded?.recordId && eligible(entry, query) && !seen.has(entry.id) && query.conditions.every((condition) => conditionMatches(entry.values[condition.fieldId], condition))).sort((left, right) => {
		for (const sort of query.sort) {
			const compared = compareValues(left.values[sort.fieldId], right.values[sort.fieldId]);
			if (compared) return sort.direction === "asc" ? compared : -compared;
		}
		return compareUnicodeCodePoints(left.id, right.id);
	});
	const entries = [...pinned, ...matched].slice(0, query.limit);
	if (entries.length === 0) diagnostics.push({
		code: "empty-source",
		severity: "nonblocking",
		message: "The collection query produced no Entries."
	});
	return {
		status: "ready",
		entries,
		diagnostics
	};
}
function isScalarQueryField(field) {
	return ![
		"object",
		"list",
		"asset-use",
		"reference",
		"reference-list"
	].includes(field.kind);
}
// src/sitemapper/model/types.ts
/** Content field kinds that can be presented verbatim as a plain route title. */
var SITEMAP_DISPLAY_TITLE_FIELD_KINDS = [
	"text",
	"long-text",
	"slug"
];
function isSitemapDisplayTitleFieldKind(kind) {
	return SITEMAP_DISPLAY_TITLE_FIELD_KINDS.includes(kind);
}
// src/sitemapper/model/validate.ts
var DOCUMENT_KEYS = [
	"schemaVersion",
	"id",
	"name",
	"root",
	"navigation"
];
var NODE_REQUIRED_KEYS = [
	"id",
	"title",
	"source",
	"children"
];
var NODE_OPTIONAL_KEYS = ["slug", "notes"];
var REF_KEYS = ["providerId", "recordId"];
function hasExactKeys(value, required, optional = []) {
	const allowed = /* @__PURE__ */ new Set([...required, ...optional]);
	return required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => allowed.has(key));
}
function failure(code, path) {
	return {
		ok: false,
		code,
		path
	};
}
function validRef(value) {
	return isPlainObject(value) && hasExactKeys(value, REF_KEYS) && typeof value.providerId === "string" && value.providerId.length > 0 && isSafeRecordId(value.recordId);
}
function validSitemapEntryRef(value) {
	return isPlainObject(value) && hasExactKeys(value, [
		"providerId",
		"modelId",
		"recordId"
	]) && typeof value.providerId === "string" && value.providerId.length > 0 && isSafeRecordId(value.modelId) && isSafeRecordId(value.recordId);
}
function safeNavigationUrl(value) {
	if (typeof value !== "string" || !value || value.trim() !== value || value.includes("\\") || Array.from(value).some((point) => point.charCodeAt(0) <= 32 || point.charCodeAt(0) === 127)) return false;
	try {
		const url = new URL(value);
		return (url.protocol === "https:" || url.protocol === "http:") && !!url.hostname && !url.username && !url.password;
	} catch {
		return false;
	}
}
function validSitemapNavigation(value) {
	if (!isPlainObject(value) || !hasExactKeys(value, ["primary", "footer"])) return false;
	return [value.primary, value.footer].every((menu) => {
		if (!Array.isArray(menu) || menu.length > 1e4) return false;
		const ids = /* @__PURE__ */ new Set();
		return menu.every((item) => {
			if (!isPlainObject(item) || !hasExactKeys(item, [
				"id",
				"label",
				"visible",
				"destination"
			]) || !isSafeRecordId(item.id) || ids.has(item.id) || typeof item.label !== "string" || !item.label.trim() || typeof item.visible !== "boolean") return false;
			ids.add(item.id);
			const target = item.destination;
			if (!isPlainObject(target)) return false;
			if (target.kind === "external") return hasExactKeys(target, ["kind", "url"]) && safeNavigationUrl(target.url);
			if (target.kind !== "route" || !hasExactKeys(target, ["kind", "nodeId"], ["entry", "ancestors"]) || typeof target.nodeId !== "string" || !target.nodeId) return false;
			if (Object.hasOwn(target, "entry") && !validSitemapEntryRef(target.entry)) return false;
			if (!Object.hasOwn(target, "ancestors")) return true;
			if (!Array.isArray(target.ancestors) || target.ancestors.length > 128) return false;
			const ancestors = /* @__PURE__ */ new Set();
			return target.ancestors.every((ancestor) => {
				if (!isPlainObject(ancestor) || !hasExactKeys(ancestor, ["nodeId", "entry"]) || typeof ancestor.nodeId !== "string" || !ancestor.nodeId || ancestors.has(ancestor.nodeId) || !validSitemapEntryRef(ancestor.entry)) return false;
				ancestors.add(ancestor.nodeId);
				return true;
			});
		});
	});
}
function validSitemapSource(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if (value.kind === "unassigned") return hasExactKeys(value, ["kind"]);
	if (value.kind === "composition") return hasExactKeys(value, ["kind", "ref"]) && validRef(value.ref);
	if (value.kind !== "mapping" || !hasExactKeys(value, [
		"kind",
		"ref",
		"route"
	]) || !validRef(value.ref)) return false;
	const route = value.route;
	if (!isPlainObject(route) || typeof route.kind !== "string") return false;
	if (route.kind === "selected-entry") return hasExactKeys(route, ["kind", "entry"]) && validSitemapEntryRef(route.entry);
	return route.kind === "single" ? hasExactKeys(route, ["kind"]) : route.kind === "entry-field" && hasExactKeys(route, ["kind", "fieldId"], ["titleFieldId"]) && isSafeRecordId(route.fieldId) && (!Object.hasOwn(route, "titleFieldId") || isSafeRecordId(route.titleFieldId));
}
function validateNode(value, path, seenIds, ancestors) {
	if (ancestors.size > 128 || seenIds.size >= 1e4) return failure("tree-limit", path);
	if (!isPlainObject(value)) return failure("invalid-node-keys", path);
	if (ancestors.has(value)) return failure("cycle", path);
	ancestors.add(value);
	try {
		if (!hasExactKeys(value, NODE_REQUIRED_KEYS, NODE_OPTIONAL_KEYS)) return failure("invalid-node-keys", path);
		if (typeof value.id !== "string" || value.id.length === 0) return failure("invalid-node-id", `${path}.id`);
		if (seenIds.has(value.id)) return failure("duplicate-node-id", `${path}.id`);
		seenIds.add(value.id);
		if (typeof value.title !== "string") return failure("invalid-node-title", `${path}.title`);
		if (Object.hasOwn(value, "slug") && typeof value.slug !== "string") return failure("invalid-node-slug", `${path}.slug`);
		if (Object.hasOwn(value, "notes") && typeof value.notes !== "string") return failure("invalid-node-notes", `${path}.notes`);
		if (!validSitemapSource(value.source)) return failure("invalid-source", `${path}.source`);
		if (!Array.isArray(value.children)) return failure("invalid-children", `${path}.children`);
		for (let index = 0; index < value.children.length; index += 1) {
			const childFailure = validateNode(value.children[index], `${path}.children[${index}]`, seenIds, ancestors);
			if (childFailure) return childFailure;
		}
		return;
	} finally {
		ancestors.delete(value);
	}
}
/** Validate one untrusted value and return either the typed document or a code. */
function isStructurallyValidDocument(value) {
	if (!isPlainObject(value)) return failure("not-an-object", "$");
	if (!hasExactKeys(value, DOCUMENT_KEYS)) return failure("invalid-document-keys", "$");
	if (value.schemaVersion !== 3) return failure("unsupported-schema-version", "$.schemaVersion");
	if (typeof value.id !== "string" || value.id.length === 0) return failure("invalid-document-id", "$.id");
	if (typeof value.name !== "string") return failure("invalid-document-name", "$.name");
	if (!validSitemapNavigation(value.navigation)) return failure("invalid-navigation", "$.navigation");
	if (!Array.isArray(value.root) || value.root.length !== 1) return failure("root-cardinality", "$.root");
	const seenIds = /* @__PURE__ */ new Set();
	const ancestors = /* @__PURE__ */ new Set([value]);
	for (let index = 0; index < value.root.length; index += 1) {
		const nodeFailure = validateNode(value.root[index], `$.root[${index}]`, seenIds, ancestors);
		if (nodeFailure) return nodeFailure;
	}
	if (!isJsonSafe(value)) return failure("not-json-safe", "$");
	return {
		ok: true,
		document: value
	};
}
// src/sitemapper/model/codec.ts
/** Dispatch an untrusted value by integer schemaVersion only. */
function decodeSitemapDocument(value) {
	if (!isPlainObject(value)) return { status: "malformed" };
	const schemaVersion = value.schemaVersion;
	if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion)) return { status: "malformed" };
	if (schemaVersion === 3) return {
		status: "current",
		document: value
	};
	if (schemaVersion > 3) return {
		status: "future-schema",
		foundSchemaVersion: schemaVersion
	};
	return { status: "malformed" };
}
// src/sitemapper/routes/expand.ts
function isDotPathAlias(part) {
	let decoded = part.normalize("NFC");
	for (let pass = 0; pass < 32; pass += 1) {
		let next;
		try {
			next = decodeURIComponent(decoded);
		} catch {
			return false;
		}
		if (next === decoded) return decoded.split("/").some((candidate) => candidate === "." || candidate === "..");
		decoded = next.normalize("NFC");
	}
	return true;
}
function encodedParts(fragment) {
	try {
		const rawParts = fragment.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
		if (rawParts.some(isDotPathAlias)) return { ok: false };
		return {
			ok: true,
			parts: rawParts.map((part) => encodeURIComponent(part.normalize("NFC")))
		};
	} catch (error) {
		if (error instanceof URIError) return { ok: false };
		throw error;
	}
}
function authoredPath(fragments) {
	const parts = fragments.flatMap((fragment) => {
		const encoded = encodedParts(fragment);
		return encoded.ok ? encoded.parts : [encodeURIComponent("�")];
	});
	return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}
function entrySegment(value) {
	if (typeof value !== "string") return {
		ok: false,
		missing: value === void 0 || value === null
	};
	const normalized = value.trim().normalize("NFC");
	if (!normalized) return {
		ok: false,
		missing: true
	};
	if (normalized.includes("/") || normalized.includes("?") || normalized.includes("#") || isDotPathAlias(normalized)) return {
		ok: false,
		missing: false
	};
	try {
		return {
			ok: true,
			segment: encodeURIComponent(normalized)
		};
	} catch (error) {
		if (error instanceof URIError) return {
			ok: false,
			missing: false
		};
		throw error;
	}
}
function append(base, segment) {
	return base === "/" ? `/${segment}` : `${base}/${segment}`;
}
async function expandSitemapRoutes({ document, catalog, policy = "release" }) {
	const diagnostics = [];
	const metadata = /* @__PURE__ */ new Map();
	const cap = 1e4;
	const diagnose = (node, code, message, extra = {}) => {
		diagnostics.push({
			code,
			nodeId: node.id,
			message,
			...extra
		});
	};
	const authored = [], seenNodes = /* @__PURE__ */ new Set(), ids = /* @__PURE__ */ new Set();
	const pending = document.root.map((node) => ({
		node,
		depth: 1
	}));
	while (pending.length) {
		const { node, depth } = pending.pop();
		if (depth > 128 || authored.length >= cap || seenNodes.has(node) || ids.has(node.id)) {
			diagnostics.push({
				code: "invalid-tree",
				nodeId: node.id,
				message: "Sitemap tree exceeds its bounds or repeats a node identity."
			});
			return {
				routes: [],
				derivedRouteCount: 0,
				diagnostics,
				nodes: /* @__PURE__ */ new Map()
			};
		}
		seenNodes.add(node);
		ids.add(node.id);
		authored.push(node);
		if (pending.length + node.children.length + authored.length > cap) {
			diagnostics.push({
				code: "invalid-tree",
				nodeId: node.id,
				message: "Sitemap authored tree exceeds 10,000 nodes."
			});
			return {
				routes: [],
				derivedRouteCount: 0,
				diagnostics,
				nodes: /* @__PURE__ */ new Map()
			};
		}
		for (const child of node.children) pending.push({
			node: child,
			depth: depth + 1
		});
	}
	const prepare = async (node, externalAncestor = false) => {
		const variants = [];
		const fragment = node.slug ?? "";
		const encoded = encodedParts(fragment);
		if (!encoded.ok) diagnose(node, "route-fragment-invalid", "A route fragment is malformed or contains a forbidden dot-path segment.");
		else if (node.source.kind !== "mapping") variants.push({
			suffix: encoded.parts.join("/"),
			displayTitle: node.title
		});
		else if (externalAncestor || /^https?:\/\//i.test(fragment.trim())) diagnose(node, "unsupported-external-base", "HTTP(S) Mapping route bases are unsupported.");
		else {
			const source = node.source;
			let resolved;
			try {
				resolved = await catalog.resolveMapping(source.ref);
			} catch (error) {
				resolved = {
					status: "provider-error",
					reason: error instanceof Error ? error.message : "Mapping provider failed."
				};
			}
			if (resolved.status !== "resolved") diagnose(node, resolved.status === "not-found" ? "mapping-not-found" : resolved.status === "invalid" ? "mapping-invalid" : "mapping-provider-failure", resolved.status === "not-found" ? "The assigned Mapping was not found." : resolved.reason);
			else {
				const mapping = resolved.record;
				let readiness;
				try {
					readiness = await catalog.resolveDefinitionReadiness(mapping);
				} catch (error) {
					readiness = {
						status: "blocked",
						diagnostics: [{
							code: "readiness-provider-error",
							message: String(error)
						}]
					};
				}
				if (readiness.status !== "ready") diagnose(node, "incompatible-mapping", readiness.diagnostics.map((item) => item.message).join(" "));
				let content;
				try {
					content = await catalog.resolveContentSnapshot(mapping);
				} catch (error) {
					content = {
						status: "provider-error",
						reason: String(error)
					};
				}
				if (content.status !== "resolved") diagnose(node, content.status === "not-found" ? "content-model-not-found" : content.status === "invalid" ? "content-model-invalid" : "content-provider-failure", content.status === "not-found" ? "The Mapping Content model was not found." : content.reason);
				else {
					const { model, snapshot } = content;
					const providerId = mapping.document.contentModel.providerId;
					const owned = snapshot.entries.filter((entry) => entry.modelId === model.id);
					const eligible = (entry) => policy === "authoring-preview" || entry.lifecycle === "published";
					let entries = [];
					let blocked = readiness.status !== "ready";
					if (model.id !== mapping.document.contentModel.recordId || snapshot.diagnostics.length) {
						diagnose(node, "content-model-invalid", "The Content snapshot is incomplete or belongs to another model.");
						blocked = true;
					}
					if (source.route.kind === "selected-entry") {
						const ref = source.route.entry;
						const entry = owned.find(({ id }) => id === ref.recordId);
						if (model.document.kind !== "collection" || mapping.document.mode.kind !== "collection" || ref.providerId !== providerId || ref.modelId !== model.id || !entry) {
							diagnose(node, "selected-entry-invalid", "The selected collection Entry is missing or does not belong to this Mapping model/provider.");
							blocked = true;
						} else if (!eligible(entry)) {
							diagnose(node, "entry-ineligible", "The selected Entry is excluded by release publication policy.", { entryId: entry.id });
							blocked = true;
						} else entries = [entry];
					} else if (source.route.kind === "single") {
						if (mapping.document.mode.kind !== "single" || model.document.kind !== "single") {
							diagnose(node, "wrong-route-mode", "Single routes require a singleton Mapping/model; select a collection Entry explicitly.");
							blocked = true;
						} else if (owned.length !== 1) {
							diagnose(node, "single-entry-count", "A singleton route requires exactly one Entry.");
							blocked = true;
						} else if (!eligible(owned[0])) {
							diagnose(node, "entry-ineligible", "The singleton Entry is excluded by release publication policy.");
							blocked = true;
						} else entries = owned;
					} else if (mapping.document.mode.kind !== "collection" || model.document.kind !== "collection") {
						diagnose(node, "wrong-route-mode", "Entry-field routes require a collection Mapping/model.");
						blocked = true;
					} else {
						const query = evaluateCollectionQuery({
							model,
							providerId,
							entries: snapshot.entries,
							query: {
								...mapping.document.mode.query,
								publication: policy === "release" ? "published-only" : mapping.document.mode.query.publication
							}
						});
						entries = query.entries;
						blocked ||= query.status === "blocked";
						for (const item of query.diagnostics) diagnose(node, `collection-query-${item.code}`, item.message, {
							severity: item.severity,
							...item.entryId ? { entryId: item.entryId } : {}
						});
					}
					metadata.set(node.id, {
						name: mapping.document.name,
						model: model.document.name,
						kind: model.document.kind,
						entryCount: entries.length,
						slugFields: model.document.fields.filter((field) => field.kind === "slug").map(({ id, label }) => ({
							id,
							label
						})),
						titleFields: model.document.fields.filter((field) => isSitemapDisplayTitleFieldKind(field.kind)).map(({ id, label }) => ({
							id,
							label
						}))
					});
					const fieldId = source.route.kind === "entry-field" ? source.route.fieldId : void 0;
					const field = model.document.fields.find(({ id }) => id === fieldId);
					const titleId = source.route.kind === "entry-field" ? source.route.titleFieldId : void 0;
					const titleField = model.document.fields.find(({ id }) => id === titleId);
					if (source.route.kind === "entry-field") {
						if (!field || field.kind !== "slug") {
							diagnose(node, field ? "route-field-not-slug" : "route-field-missing", "The selected Entry route field must be an existing slug field.");
							blocked = true;
						}
						if (titleId !== void 0 && (!titleField || !isSitemapDisplayTitleFieldKind(titleField.kind))) {
							diagnose(node, titleField ? "title-field-not-textual" : "title-field-missing", "The selected Entry title field must be an existing textual field.");
							blocked = true;
						}
					}
					if (!blocked) for (const entry of entries) {
						const segment = field ? entrySegment(entry.values[field.id]) : void 0;
						if (segment && !segment.ok) diagnose(node, segment.missing ? "entry-slug-missing" : "entry-slug-invalid", "Entry slug is missing or contains a forbidden route delimiter.", { entryId: entry.id });
						else {
							const value = titleId ? entry.values[titleId] : void 0;
							variants.push({
								suffix: [...encoded.parts, ...segment?.ok ? [segment.segment] : []].join("/"),
								displayTitle: typeof value === "string" && value.trim() ? value : node.title,
								selectedEntry: {
									providerId,
									modelId: model.id,
									recordId: entry.id
								}
							});
						}
					}
				}
			}
		}
		const children = [];
		for (const child of node.children) children.push(await prepare(child, externalAncestor || /^https?:\/\//i.test(fragment.trim())));
		const descendants = children.reduce((sum, child) => Math.min(10001, sum + child.count), 0);
		return {
			node,
			variants,
			children,
			count: Math.min(10001, variants.length * (1 + descendants))
		};
	};
	const plans = [];
	for (const root of document.root) plans.push(await prepare(root));
	const total = plans.reduce((sum, plan) => Math.min(10001, sum + plan.count), 0);
	const routes = [];
	if (total > cap) diagnostics.push({
		code: "route-limit",
		nodeId: document.root[0]?.id ?? "",
		message: "Sitemap expansion exceeds the 10,000-route limit; no route families were materialized."
	});
	else {
		const emit = (plan, base, ancestors) => {
			for (const variant of plan.variants) {
				const pathname = variant.suffix ? append(base, variant.suffix) : base;
				const route = {
					pathname,
					nodeId: plan.node.id,
					sourceKind: plan.node.source.kind,
					displayTitle: variant.displayTitle,
					ancestors,
					...variant.selectedEntry ? {
						selectedEntry: variant.selectedEntry,
						entryId: variant.selectedEntry.recordId
					} : {}
				};
				routes.push(route);
				const chain = [...ancestors, {
					nodeId: route.nodeId,
					pathname,
					displayTitle: route.displayTitle,
					...route.selectedEntry ? { selectedEntry: route.selectedEntry } : {}
				}];
				for (const child of plan.children) emit(child, pathname, chain);
			}
		};
		for (const plan of plans) emit(plan, "/", []);
	}
	const paths = /* @__PURE__ */ new Map();
	for (const route of routes) {
		const matches = paths.get(route.pathname) ?? [];
		matches.push(route);
		paths.set(route.pathname, matches);
	}
	for (const [path, matches] of paths) if (matches.length > 1) for (const route of matches) diagnostics.push({
		code: "route-collision",
		nodeId: route.nodeId,
		entryId: route.entryId,
		path,
		message: `Route ${path} has ${matches.length} concrete destinations.`
	});
	const nodes = /* @__PURE__ */ new Map();
	for (const node of authored) {
		const localRoutes = routes.filter((route) => route.nodeId === node.id), localDiagnostics = diagnostics.filter((item) => item.nodeId === node.id);
		nodes.set(node.id, {
			derivedRouteCount: localRoutes.length,
			...localRoutes[0] ? { samplePath: localRoutes[0].pathname } : {},
			status: localDiagnostics.some((item) => item.severity !== "nonblocking") ? "blocked" : "ready",
			diagnostics: localDiagnostics,
			...metadata.has(node.id) ? { mapping: metadata.get(node.id) } : {}
		});
	}
	return {
		routes,
		derivedRouteCount: routes.length,
		samplePath: routes[0]?.pathname,
		diagnostics,
		nodes
	};
}
// src/sitemapper/routes/navigation.ts
function indexRoutes(routes) {
	const byNode = /* @__PURE__ */ new Map(), paths = /* @__PURE__ */ new Map();
	for (const route of routes) {
		const siblings = byNode.get(route.nodeId) ?? [];
		siblings.push(route);
		byNode.set(route.nodeId, siblings);
		paths.set(route.pathname, (paths.get(route.pathname) ?? 0) + 1);
	}
	return {
		byNode,
		paths
	};
}
function sameSitemapEntry(a, b) {
	return a === void 0 ? b === void 0 : b !== void 0 && a.providerId === b.providerId && a.modelId === b.modelId && a.recordId === b.recordId;
}
function resolveDestination(destination, index) {
	if (destination.kind === "external") return safeNavigationUrl(destination.url) ? {
		status: "resolved",
		href: destination.url,
		external: true
	} : { status: "unsafe" };
	const matches = (index.byNode.get(destination.nodeId) ?? []).filter((route) => (destination.entry === void 0 || sameSitemapEntry(route.selectedEntry, destination.entry)) && (destination.ancestors === void 0 || (() => {
		const ancestors = route.ancestors.filter((ancestor) => ancestor.selectedEntry);
		return ancestors.length === destination.ancestors.length && ancestors.every((ancestor, index) => ancestor.nodeId === destination.ancestors[index].nodeId && sameSitemapEntry(ancestor.selectedEntry, destination.ancestors[index].entry));
	})()));
	if (!matches.length) return { status: "stale" };
	if (matches.length !== 1 || index.paths.get(matches[0].pathname) !== 1) return { status: "ambiguous" };
	return {
		status: "resolved",
		href: matches[0].pathname,
		external: false,
		nodeId: matches[0].nodeId
	};
}
function resolveSitemapNavigation(navigation, routes) {
	const output = {
		primary: [],
		footer: [],
		diagnostics: []
	};
	const index = indexRoutes(routes);
	for (const menu of ["primary", "footer"]) for (const item of navigation[menu]) {
		if (!item.visible) continue;
		const target = resolveDestination(item.destination, index);
		if (target.status !== "resolved") output.diagnostics.push({
			code: `navigation-${target.status}`,
			menu,
			itemId: item.id,
			message: `Navigation item "${item.label}" has a ${target.status} destination.`
		});
		else output[menu].push({
			id: item.id,
			label: item.label,
			href: target.href,
			external: target.external,
			...target.nodeId ? { nodeId: target.nodeId } : {}
		});
	}
	return output;
}
// src/assets/references/resolver.ts
function pinValue(pin) {
	return {
		providerId: pin.providerId,
		assetId: pin.assetId,
		versionId: pin.versionId,
		checksum: pin.checksum,
		mimeType: pin.mimeType,
		byteLength: pin.byteLength,
		url: pin.url
	};
}
function parseManagedAssetUrl(value, providerId = "asset-files") {
	if (!value.startsWith("/uploaded-assets/asset-")) return void 0;
	const exact = /^([^/]+)\/sha256-([0-9a-f]{64})$/.exec(value.slice(23));
	if (exact) {
		const pin = {
			providerId,
			assetId: exact[1],
			versionId: exact[2]
		};
		return validateAssetVersionRef(pin) && value === assetAuthoringUrl(pin.assetId, pin.versionId) ? pin : void 0;
	}
	const ref = {
		providerId,
		assetId: value.slice(23)
	};
	return validateAssetAssetRef(ref) && value === assetAuthoringUrl(ref.assetId) ? ref : void 0;
}
function isImmutableAssetUrl(value) {
	return ASSET_CHECKSUM_URL_PATTERN.test(value);
}
function validateAssetReferenceLock(value) {
	if (!value || typeof value !== "object" || Object.keys(value).sort().join(",") !== "mutationToken,pins,providerId,schemaVersion") return false;
	const lock = value;
	if (lock.schemaVersion !== 1 || !validateAssetAssetRef({
		providerId: lock.providerId,
		assetId: "check"
	}) || !isValidAssetChecksum(lock.mutationToken) || !Array.isArray(lock.pins)) return false;
	const heads = /* @__PURE__ */ new Map();
	return lock.pins.every((entry, index) => {
		if (!entry || !["assetId,byteLength,checksum,headVersionId,metadataRevision,mimeType,providerId,url,versionId", "assetId,byteLength,checksum,fileName,headVersionId,metadataRevision,mimeType,providerId,url,versionId"].includes(Object.keys(entry).sort().join(","))) return false;
		const { metadataRevision, headVersionId, fileName, ...pin } = entry;
		if (Object.hasOwn(entry, "fileName") && !isValidAssetFileName(fileName)) return false;
		const prior = heads.get(entry.assetId);
		if (prior && (prior.revision !== metadataRevision || prior.version !== headVersionId)) return false;
		heads.set(entry.assetId, {
			revision: metadataRevision,
			version: headVersionId
		});
		return validateAssetVersionPin(pin) && isValidAssetChecksum(headVersionId) && entry.providerId === lock.providerId && Number.isSafeInteger(metadataRevision) && metadataRevision > 0 && (index === 0 || assetPinKey(lock.pins[index - 1]) < assetPinKey(pin));
	});
}
function resolvePinnedAsset(ref, lock) {
	if (!validateAssetAssetRef(ref) && !validateAssetVersionRef(ref) || !validateAssetReferenceLock(lock)) return void 0;
	const matches = lock.pins.filter((pin) => pin.providerId === ref.providerId && pin.assetId === ref.assetId && ("versionId" in ref ? pin.versionId === ref.versionId : pin.versionId === pin.headVersionId));
	if (matches.length !== 1) return void 0;
	return pinValue(matches[0]);
}
// src/site-project/assets/markdown.ts
var label$1 = (value) => value.replace(/\s+/g, " ").trim().toUpperCase();
function decodeDestination(value) {
	return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, "$1").replace(/&(?:#(\d+)|#x([a-f\d]+)|(amp|lt|gt|quot|apos|sol|colon|lowbar|period));/gi, (source, decimal, hex, named) => {
		if (named) return {
			amp: "&",
			lt: "<",
			gt: ">",
			quot: "\"",
			apos: "'",
			sol: "/",
			colon: ":",
			lowbar: "_",
			period: "."
		}[named.toLowerCase()] ?? source;
		const point = Number.parseInt(decimal || hex, decimal ? 10 : 16);
		return point > 0 && point <= 1114111 && !(point >= 55296 && point <= 57343) ? String.fromCodePoint(point) : "�";
	});
}
/** Only AST link/image destinations are eligible for rewriting. Titles, code,
* raw HTML, surrounding prose, and unused reference definitions are untouched. */
function markdownAssetDestinations(source) {
	const tree = parser.parse(source), definitions = /* @__PURE__ */ new Map();
	const uses = [];
	tree.iterate({ enter(node) {
		if (node.name === "LinkReference") {
			const id = node.node.getChild("LinkLabel"), url = node.node.getChild("URL");
			if (id && url) {
				const key = label$1(source.slice(id.from + 1, id.to - 1));
				if (!definitions.has(key)) definitions.set(key, url);
			}
		} else if (node.name === "Link" || node.name === "Image" || node.name === "Autolink") uses.push(node.node);
	} });
	return uses.flatMap((use) => {
		let url = use.getChild("URL");
		if (!url) {
			const reference = use.getChild("LinkLabel"), raw = reference ? source.slice(reference.from + 1, reference.to - 1) : "";
			const closing = use.getChildren("LinkMark").find((mark) => source.slice(mark.from, mark.to) === "]");
			const key = label$1(raw || source.slice(use.from + (use.name === "Image" ? 2 : 1), closing?.from ?? use.to - 1));
			url = definitions.get(key) ?? null;
		}
		if (!url) return [];
		let from = url.from, to = url.to;
		if (source[from] === "<" && source[to - 1] === ">") {
			from++;
			to--;
		}
		return [{
			from,
			to,
			useFrom: use.from,
			useTo: use.to,
			value: decodeDestination(source.slice(from, to)),
			kind: use.name === "Image" ? "image" : "link"
		}];
	});
}
function rewriteMarkdownDestinations(source, resolve) {
	const edits = /* @__PURE__ */ new Map();
	for (const destination of markdownAssetDestinations(source)) {
		const value = resolve(destination);
		if (value !== void 0 && value !== destination.value) edits.set(`${destination.from}:${destination.to}`, {
			...destination,
			value
		});
	}
	let output = source;
	for (const edit of [...edits.values()].sort((a, b) => b.from - a.from)) output = output.slice(0, edit.from) + edit.value + output.slice(edit.to);
	return output;
}
// src/site-project/assets/impact.ts
var URL_PROPERTIES = /* @__PURE__ */ new Set([
	"src",
	"href",
	"poster",
	"url"
]);
var managedHint = (value) => value.includes("/uploaded-assets/asset-") || value.includes("/uploaded-assets/sha256-");
function collector(options = {}) {
	const index = {
		complete: true,
		references: [],
		advisory: []
	};
	const advisory = (location, reason, value, unknown = false) => {
		index.advisory.push({
			location,
			reason,
			value
		});
		if (unknown) index.complete = false;
	};
	const url = (value, location) => {
		if (options.preservePinnedUrls && isImmutableAssetUrl(value)) return value;
		const providerId = options.providerId ?? options.lock?.providerId;
		if (!providerId && managedHint(value)) {
			advisory(location, "Managed URL requires an available Assets provider identity.", value, true);
			return value;
		}
		const ref = providerId ? parseManagedAssetUrl(value, providerId) : void 0;
		if (ref) {
			index.references.push({
				ref,
				location
			});
			return options.lock ? resolvePinnedAsset(ref, options.lock)?.url ?? value : value;
		}
		if (isImmutableAssetUrl(value)) {
			const matches = options.lock?.pins.filter((pin) => pin.url === value).map(({ providerId, assetId, versionId }) => ({
				providerId,
				assetId,
				versionId
			})) ?? options.snapshot?.records.flatMap((record) => record.document.versions.filter((version) => version.url === value).map((version) => ({
				providerId,
				assetId: record.id,
				versionId: version.id
			})));
			if (matches?.length) for (const exact of matches) index.references.push({
				ref: exact,
				location
			});
			else advisory(location, "Immutable Assets URL has no known asset/version association.", value, true);
			return value;
		}
		advisory(location, managedHint(value) ? "Unrecognized managed URL; it was not rewritten." : "External or unmanaged URL preserved verbatim.", value, managedHint(value));
		return value;
	};
	const markdown = (value, location) => {
		const downloads = assetDownloadBlocks(value);
		for (const item of downloads) {
			if (!item.block) {
				advisory(location, "Malformed managed download block.", value.slice(item.from, item.to), true);
				continue;
			}
			if (options.preservePinnedUrls && item.block.resolved) continue;
			const ref = item.block.use.asset;
			index.references.push({
				ref,
				location: {
					...location,
					markdown: {
						from: item.from,
						to: item.to,
						useFrom: item.from,
						useTo: item.to
					}
				}
			});
			if (options.lock) {
				const pin = resolvePinnedAsset(ref, options.lock);
				const metadata = options.lock.pins.find((candidate) => candidate.providerId === pin?.providerId && candidate.assetId === pin?.assetId && candidate.versionId === pin?.versionId);
				if (!pin || !metadata?.fileName) advisory(location, "Download display metadata is absent from the captured Assets lock.", value.slice(item.from, item.to), true);
			}
		}
		const destinations = markdownAssetDestinations(value);
		for (const destination of destinations) url(destination.value, {
			...location,
			markdown: {
				from: destination.from,
				to: destination.to,
				useFrom: destination.useFrom,
				useTo: destination.useTo
			}
		});
		let offset = value.indexOf("/uploaded-assets/");
		while (offset >= 0) {
			if (!destinations.some(({ from, to }) => offset >= from && offset < to)) advisory(location, "Managed-looking text outside a parsed Markdown destination is advisory only.", value.slice(offset, offset + 120), true);
			offset = value.indexOf("/uploaded-assets/", offset + 1);
		}
		if (options.lock && downloads.length) for (const item of [...downloads].reverse()) {
			if (!item.block) continue;
			const pin = resolvePinnedAsset(item.block.use.asset, options.lock);
			const metadata = options.lock.pins.find((candidate) => candidate.providerId === pin?.providerId && candidate.assetId === pin?.assetId && candidate.versionId === pin?.versionId);
			if (!pin || !metadata?.fileName) continue;
			const resolved = {
				url: pin.url,
				fileName: assetDownloadFileName(metadata.fileName, pin.mimeType),
				mimeType: pin.mimeType,
				byteLength: pin.byteLength
			};
			value = value.slice(0, item.from) + assetDownloadMarkdown(item.block.use, resolved) + value.slice(item.to);
		}
		return options.lock ? rewriteMarkdownDestinations(value, (destination) => {
			const ref = parseManagedAssetUrl(destination.value, options.providerId ?? options.lock.providerId);
			return ref ? resolvePinnedAsset(ref, options.lock)?.url : void 0;
		}) : value;
	};
	const arbitrary = (value, location) => {
		if (typeof value === "string" && managedHint(value)) advisory(location, "Managed-looking value has no supported URL/Markdown declaration.", value, true);
		else if (validateAssetAssetRef(value) || validateAssetVersionRef(value)) index.references.push({
			ref: value,
			location
		});
		else if (Array.isArray(value)) value.forEach((item, i) => arbitrary(item, {
			...location,
			valuePath: [...location.valuePath, i]
		}));
		else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) arbitrary(item, {
			...location,
			valuePath: [...location.valuePath, key]
		});
	};
	const content = (schema, value, location) => {
		if (value === void 0) return value;
		if (schema.kind === "asset-use" && value !== null) {
			const ref = typeof value === "object" && "asset" in value ? value.asset : void 0;
			if (validateAssetAssetRef(ref) || validateAssetVersionRef(ref)) index.references.push({
				ref,
				location: {
					...location,
					selectionPath: location.valuePath,
					valuePath: [...location.valuePath, "asset"]
				}
			});
			else advisory(location, "The asset reference is invalid. Usage cannot be verified.", "", true);
			return value;
		}
		if (schema.kind === "url" && typeof value === "string") return url(value, location);
		if (schema.kind === "markdown" && typeof value === "string") return markdown(value, location);
		if (schema.kind === "object" && value && typeof value === "object" && !Array.isArray(value)) for (const field of schema.fields) {
			const next = content(field, value[field.id], {
				...location,
				valuePath: [...location.valuePath, field.id]
			});
			if (next !== void 0) value[field.id] = next;
		}
		else if (schema.kind === "list" && Array.isArray(value)) value.forEach((item, i) => {
			value[i] = content(schema.item, item, {
				...location,
				valuePath: [...location.valuePath, i]
			});
		});
		else arbitrary(value, location);
		return value;
	};
	const property = (schema, value, location, key) => {
		if (typeof value === "string" && schema.schema.type === "string") {
			if (schema.editor.kind === "text" && schema.editor.mode === "markdown-source") return markdown(value, location);
			if (URL_PROPERTIES.has(key) || "format" in schema.schema && schema.schema.format === "url") return url(value, location);
		}
		if (schema.schema.type === "object" && value && typeof value === "object" && !Array.isArray(value)) {
			if (validateAssetAssetRef(value) || validateAssetVersionRef(value)) index.references.push({
				ref: value,
				location
			});
			else for (const field of schema.schema.fields) {
				const next = property(field, value[field.key], {
					...location,
					valuePath: [...location.valuePath, field.key]
				}, field.key);
				if (next !== void 0) value[field.key] = next;
			}
		} else if (schema.schema.type === "array" && Array.isArray(value)) value.forEach((item, i) => {
			value[i] = property(schema.schema.type === "array" ? schema.schema.items : schema, item, {
				...location,
				valuePath: [...location.valuePath, i]
			}, key);
		});
		else if (schema.schema.type === "tuple" && Array.isArray(value)) schema.schema.items.forEach((field, i) => {
			if (value[i] !== void 0) value[i] = property(field, value[i], {
				...location,
				valuePath: [...location.valuePath, i]
			}, key);
		});
		else arbitrary(value, location);
		return value;
	};
	const composition = (document, catalog, location) => {
		const walk = (nodes) => {
			for (const node of nodes) {
				const component = catalog.get(node.componentId);
				if (component) node.props = {
					...copyJson(component.defaults),
					...node.props
				};
				if (!component) {
					index.complete = false;
					index.advisory.push({
						location: {
							...location,
							nodeId: node.id,
							valuePath: []
						},
						reason: "Component declaration is unavailable; usage cannot be proven complete."
					});
				}
				for (const [key, value] of Object.entries(node.props)) {
					const at = {
						...location,
						nodeId: node.id,
						property: key,
						valuePath: [key]
					};
					const field = component?.fields.find((field) => field.prop === key);
					if (field && typeof value === "string" && field.editor.kind === "text" && field.editor.mode === "markdown-source" && assetDownloadBlocks(value).length && downloadMarkdownProperty(component, node.props) !== key) advisory(at, "Download blocks require a component with one Markdown field and no slots.", value, true);
					if (field) node.props[key] = property(field, value, at, key);
					else arbitrary(value, at);
				}
				for (const children of Object.values(node.slots)) walk(children);
			}
		};
		walk(document.root);
	};
	return {
		index,
		content,
		composition
	};
}
function resolveCompositionAsset(document, catalog, options = {}) {
	const output = copyJson(document), scan = collector(options);
	scan.composition(output, catalog, {
		domain: "compositions",
		providerId: "preview",
		recordId: document.id
	});
	return {
		document: output,
		index: scan.index
	};
}
function resolveSiteProjectAsset(project, catalog, options = {}) {
	const output = copyJson(project), scan = collector(options);
	for (const provider of output.providers.content) for (const entry of provider.entries) {
		const model = provider.models.find(({ id }) => id === entry.modelId);
		if (!model) {
			scan.index.complete = false;
			continue;
		}
		for (const field of model.document.fields) {
			const value = scan.content(field, entry.values[field.id], {
				domain: "content",
				providerId: provider.id,
				modelId: model.id,
				recordId: entry.id,
				fieldId: field.id,
				valuePath: []
			});
			if (value !== void 0) entry.values[field.id] = value;
		}
	}
	for (const provider of output.providers.compositions) for (const record of provider.records) scan.composition(record.document, catalog, {
		domain: "compositions",
		providerId: provider.id,
		recordId: record.id
	});
	for (const route of options.routes ?? []) {
		const start = scan.index.references.length;
		const document = copyJson(route.composition.document);
		scan.composition(document, catalog, {
			domain: "materialization",
			providerId: route.composition.local.providerId,
			recordId: route.composition.local.recordId,
			sourceRecordId: route.composition.local.recordId,
			pathname: route.pathname
		});
		if (route.composition.linkedSource) scan.composition(copyJson(route.composition.linkedSource.document), catalog, {
			domain: "materialization",
			providerId: route.composition.linkedSource.ref.providerId,
			recordId: route.composition.linkedSource.ref.recordId,
			sourceRecordId: route.composition.linkedSource.ref.recordId,
			pathname: route.pathname
		});
		for (const impact of scan.index.references.slice(start)) {
			const source = route.materializationSources?.find((source) => source.renderedNodeId === impact.location.nodeId);
			if (source) impact.location = {
				...impact.location,
				providerId: source.providerId,
				recordId: source.recordId,
				sourceRecordId: source.recordId,
				nodeId: source.nodeId,
				attachmentId: source.attachmentId,
				entries: source.entries
			};
		}
	}
	scan.index.references.sort((a, b) => compareUnicodeCodePoints(JSON.stringify([a.ref, a.location]), JSON.stringify([b.ref, b.location])));
	return {
		project: output,
		index: scan.index
	};
}
// src/shared/group-by.ts
/** The items under each key, in the order they came. */
function groupBy(items, keyOf) {
	const groups = /* @__PURE__ */ new Map();
	for (const item of items) {
		const key = keyOf(item);
		const own = groups.get(key);
		if (own) own.push(item);
		else groups.set(key, [item]);
	}
	return groups;
}
// src/site-project/model/provider-registry.ts
/**
* Stable SiteProject provider ids and their current browser-provider ids.
*
* Authoring persists to the host project's files, so every domain names its
* filesystem provider. Keeping the mapping explicit prevents adapters from
* accepting arbitrary provider strings and leaves the portable contract
* independent of browser provider construction; the two identities happen to
* match again today.
*/
var SITE_PROJECT_PROVIDER_REGISTRY = Object.freeze({
	compositions: Object.freeze({ files: Object.freeze({
		logicalId: "files",
		browserProviderId: "files"
	}) }),
	content: Object.freeze({ "content-filesystem": Object.freeze({
		logicalId: "content-filesystem",
		browserProviderId: "content-filesystem"
	}) }),
	mappings: Object.freeze({ "mapping-filesystem": Object.freeze({
		logicalId: "mapping-filesystem",
		browserProviderId: "mapping-filesystem"
	}) }),
	sitemaps: Object.freeze({ "sitemap-filesystem": Object.freeze({
		logicalId: "sitemap-filesystem",
		browserProviderId: "sitemap-filesystem"
	}) })
});
function browserProviderIdFor(domain, logicalId) {
	return SITE_PROJECT_PROVIDER_REGISTRY[domain][logicalId].browserProviderId;
}
// src/site-project/model/memory.ts
function deepFreeze(value) {
	if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
		for (const child of Object.values(value)) deepFreeze(child);
		Object.freeze(value);
	}
	return value;
}
function readonlyMap(source) {
	const facade = Object.freeze({
		get size() {
			return source.size;
		},
		get: (key) => source.get(key),
		has: (key) => source.has(key),
		entries: () => source.entries(),
		keys: () => source.keys(),
		values: () => source.values(),
		forEach: (callback, thisArg) => {
			source.forEach((value, key) => callback.call(thisArg, value, key, facade));
		},
		[Symbol.iterator]: () => source[Symbol.iterator]()
	});
	return facade;
}
function createDomainAdapters(domain, collections) {
	const providers = collections.map((collection) => {
		const records = collection.records;
		const byId = new Map(records.map((record) => [record.id, record]));
		const store = Object.freeze({
			providerId: collection.id,
			list: () => records,
			get: (recordId) => byId.get(recordId)
		});
		return Object.freeze({
			descriptor: Object.freeze({
				id: collection.id,
				browserProviderId: browserProviderIdFor(domain, collection.id)
			}),
			store
		});
	});
	const storeIndex = new Map(providers.map((provider) => [provider.descriptor.id, provider.store]));
	const stores = readonlyMap(storeIndex);
	const entries = providers.flatMap((provider) => provider.store.list().map((record) => Object.freeze({
		ref: Object.freeze({
			providerId: provider.descriptor.id,
			recordId: record.id
		}),
		record
	})));
	const catalog = Object.freeze({
		list: () => entries,
		resolve: (ref) => storeIndex.get(ref.providerId)?.get(ref.recordId)
	});
	return Object.freeze({
		providers: Object.freeze(providers),
		stores,
		catalog
	});
}
function createContentAdapters(collections) {
	const providers = collections.map((collection) => {
		const models = collection.models;
		const entries = collection.entries;
		const modelsById = new Map(models.map((record) => [record.id, record]));
		const entriesById = new Map(entries.map((record) => [record.id, record]));
		const store = Object.freeze({
			providerId: collection.id,
			listModels: () => models,
			getModel: (recordId) => modelsById.get(recordId),
			listEntries: (modelId) => modelId === void 0 ? entries : entries.filter((entry) => entry.modelId === modelId),
			getEntry: (recordId) => entriesById.get(recordId)
		});
		return Object.freeze({
			descriptor: Object.freeze({
				id: collection.id,
				browserProviderId: browserProviderIdFor("content", collection.id)
			}),
			store
		});
	});
	const storeIndex = new Map(providers.map((provider) => [provider.descriptor.id, provider.store]));
	const stores = readonlyMap(storeIndex);
	const modelEntries = providers.flatMap((provider) => provider.store.listModels().map((record) => Object.freeze({
		ref: Object.freeze({
			providerId: provider.descriptor.id,
			recordId: record.id
		}),
		record
	})));
	const contentEntries = providers.flatMap((provider) => provider.store.listEntries().map((record) => Object.freeze({
		ref: Object.freeze({
			providerId: provider.descriptor.id,
			recordId: record.id
		}),
		record
	})));
	const catalog = Object.freeze({
		listModels: () => modelEntries,
		resolveModel: (ref) => storeIndex.get(ref.providerId)?.getModel(ref.recordId),
		listEntries: (modelRef) => modelRef === void 0 ? contentEntries : contentEntries.filter((entry) => entry.ref.providerId === modelRef.providerId && entry.record.modelId === modelRef.recordId),
		resolveEntry: (ref) => storeIndex.get(ref.providerId)?.getEntry(ref.recordId)
	});
	return Object.freeze({
		providers: Object.freeze(providers),
		stores,
		catalog
	});
}
/** Builds immutable, read-only provider/store/catalog views over a detached snapshot. */
function createInMemorySiteProjectAdapters(project) {
	const snapshot = deepFreeze(canonicalizeSiteProject(project));
	const compositions = createDomainAdapters("compositions", snapshot.providers.compositions);
	const content = createContentAdapters(snapshot.providers.content);
	const mappings = createDomainAdapters("mappings", snapshot.providers.mappings);
	const sitemaps = createDomainAdapters("sitemaps", snapshot.providers.sitemaps);
	const activeSitemap = sitemaps.catalog.resolve(snapshot.activeSitemap);
	if (!activeSitemap) throw new TypeError("SiteProject active Sitemap is missing; validate the project before creating adapters.");
	return Object.freeze({
		project: snapshot,
		compositions,
		content,
		mappings,
		sitemaps,
		activeSitemap
	});
}
// src/site-project/compiler/enclosing.ts
/** What encloses the lists of one page: the Entry it is made from, then those of the pages above it. */
function pageEntries({ selectedEntry, ancestors }) {
	return [selectedEntry, ...ancestors.map((page) => page.selectedEntry).reverse()].flatMap((entry) => entry ?? []);
}
// src/site-project/compiler/compiler.ts
function selector(domain, providerId, collection, recordId) {
	return `$["providers"][${JSON.stringify(domain)}][?(@.id==${JSON.stringify(providerId)})][${JSON.stringify(collection)}][?(@.id==${JSON.stringify(recordId)})]`;
}
function nodeSelector(active, nodeId) {
	return `${selector("sitemaps", active.providerId, "records", active.recordId)}["document"]["root"]..[?(@.id==${JSON.stringify(nodeId)})]`;
}
function entrySelector(ref) {
	return selector("content", ref.providerId, "entries", ref.recordId);
}
function mappingSelector(ref) {
	return selector("mappings", ref.providerId, "records", ref.recordId);
}
function compositionSelector(ref) {
	return selector("compositions", ref.providerId, "records", ref.recordId);
}
function refKey(ref) {
	return `${ref.providerId}\u0000${ref.recordId}`;
}
function entryRefKey(ref) {
	return `${ref.providerId}\u0000${ref.modelId}\u0000${ref.recordId}`;
}
function findCompositionNode(nodes, id) {
	for (const node of nodes) {
		if (node.id === id) return node;
		for (const children of Object.values(node.slots)) {
			const found = findCompositionNode(children, id);
			if (found) return found;
		}
	}
}
function repeatIdentityPart(value) {
	return `${value.length.toString(36)}_${value}`;
}
function repeatedNodeId(attachmentId, entryId, nodeId) {
	return `__zudo_collection_${repeatIdentityPart(attachmentId)}_${repeatIdentityPart(entryId)}_${repeatIdentityPart(nodeId)}`;
}
function renameRepeatedNodes(nodes, attachmentId, entryId) {
	for (const node of nodes) {
		node.id = repeatedNodeId(attachmentId, entryId, node.id);
		for (const children of Object.values(node.slots)) renameRepeatedNodes(children, attachmentId, entryId);
	}
}
function countNodes(nodes) {
	return nodes.reduce((count, node) => count + 1 + Object.values(node.slots).reduce((sum, children) => sum + countNodes(children), 0), 0);
}
function nodeIds(nodes) {
	return nodes.flatMap((node) => [node.id, ...Object.values(node.slots).flatMap(nodeIds)]);
}
var MAX_MATERIALIZED_NODES = 1e4;
function compareOptional(left, right) {
	return compareUnicodeCodePoints(left ?? "", right ?? "");
}
function compareDiagnostics(left, right) {
	return compareUnicodeCodePoints(left.path, right.path) || compareOptional(left.pathname, right.pathname) || compareOptional(left.nodeId, right.nodeId) || compareOptional(left.entry?.providerId, right.entry?.providerId) || compareOptional(left.entry?.recordId, right.entry?.recordId) || compareUnicodeCodePoints(left.code, right.code) || compareUnicodeCodePoints(left.message, right.message);
}
function compareRoutes(left, right) {
	return compareUnicodeCodePoints(left.pathname, right.pathname) || compareUnicodeCodePoints(left.sitemapNode.id, right.sitemapNode.id) || compareOptional(left.selectedEntry?.providerId, right.selectedEntry?.providerId) || compareOptional(left.selectedEntry?.recordId, right.selectedEntry?.recordId);
}
function compareModules(left, right) {
	return compareUnicodeCodePoints(left.moduleSpecifier, right.moduleSpecifier) || compareUnicodeCodePoints(left.recordId, right.recordId) || compareUnicodeCodePoints(left.kind, right.kind) || compareUnicodeCodePoints(left.code, right.code);
}
function indexNodes(nodes, active, target, ancestors = []) {
	for (const node of nodes) {
		const fragments = [...ancestors, node.slug ?? ""];
		target.set(node.id, {
			node,
			path: nodeSelector(active, node.id),
			pathname: authoredPath(fragments)
		});
		indexNodes(node.children, active, target, fragments);
	}
}
function escapedIdentityPart(value) {
	let output = "";
	for (const point of value) output += `${point.codePointAt(0).toString(16).padStart(6, "0")}-`;
	return output || "empty-";
}
function stableHash(value, seed) {
	let hash = seed;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= BigInt(value.charCodeAt(index));
		hash = BigInt.asUintN(64, hash * 1099511628211n);
	}
	return hash.toString(16).padStart(16, "0");
}
function routeIdentity(project, route, active, occupied) {
	const values = [
		project.id,
		active.providerId,
		active.recordId,
		route.nodeId,
		route.selectedEntry,
		route.ancestors.map(({ nodeId, selectedEntry }) => ({
			nodeId,
			selectedEntry
		})),
		route.pathname
	];
	const input = JSON.stringify(values);
	const base = `site-route-${stableHash(input, 14695981039346656037n)}${stableHash(input, 9521211207457086692n)}`;
	let id = base;
	let collision = 0;
	while (occupied.has(id)) {
		collision += 1;
		id = `${base}-${collision}`;
	}
	occupied.add(id);
	return id;
}
function cloneDocument(document) {
	return copyJson(document);
}
function projectRouteDiagnostic(diagnostic, indexed, entryProviderId) {
	return {
		severity: "blocking",
		code: diagnostic.code,
		message: diagnostic.message,
		path: indexed.path,
		nodeId: diagnostic.nodeId,
		pathname: diagnostic.path ?? indexed.pathname,
		...diagnostic.entryId ? { entry: {
			providerId: entryProviderId ?? "unknown",
			recordId: diagnostic.entryId
		} } : {}
	};
}
function resolutionMessage(resolution) {
	switch (resolution.status) {
		case "unbound": return "The linked Composition unexpectedly resolved as unbound.";
		case "missing-template": return "The linked Global template could not be resolved.";
		case "missing-outlet": return "The linked Global template outlet is missing.";
		case "invalid-template": return "The linked source is not a valid Global template.";
		case "nested-template": return "A linked Global template cannot itself be linked.";
		case "self-reference": return "The Composition links to itself as a Global template.";
		case "incompatible-local-root": return resolution.message;
	}
}
function bindingCycle(providerId, localId, local, resolve) {
	const visited = /* @__PURE__ */ new Map();
	const chain = [];
	let currentId = localId;
	let current = local;
	while (current) {
		const seenAt = visited.get(currentId);
		if (seenAt !== void 0) return [...chain.slice(seenAt), currentId];
		visited.set(currentId, chain.length);
		chain.push(currentId);
		const next = current.document.binding?.sourceRecordId;
		if (!next) return void 0;
		currentId = next;
		current = resolve({
			providerId,
			recordId: next
		});
	}
}
function dependencyClosure(providerId, local, resolve) {
	const records = [];
	const seen = /* @__PURE__ */ new Set();
	let next = local.document.binding?.sourceRecordId;
	while (next && !seen.has(next)) {
		seen.add(next);
		const record = resolve({
			providerId,
			recordId: next
		});
		if (!record) break;
		records.push(record);
		next = record.document.binding?.sourceRecordId;
	}
	return records.sort((left, right) => compareUnicodeCodePoints(left.id, right.id));
}
function moduleSpecifier(providerId, routeRecordId, recordId) {
	return recordId === routeRecordId ? `@site-project/routes/${routeRecordId}` : `@site-project/compositions/${escapedIdentityPart(providerId)}${escapedIdentityPart(recordId)}`;
}
function asModule(plan) {
	return {
		recordId: plan.recordId,
		moduleSpecifier: plan.moduleSpecifier,
		kind: plan.kind,
		code: plan.code
	};
}
/** Every component with the props its pack gives it, as a render sees them. */
function withDefaults(nodes, catalog) {
	return nodes.map((node) => ({
		...node,
		props: {
			...catalog.get(node.componentId)?.defaults,
			...node.props
		},
		slots: Object.fromEntries(Object.entries(node.slots).map(([slotId, children]) => [slotId, withDefaults(children, catalog)]))
	}));
}
/** The project with its files pinned and its component defaults filled in, and what a release refuses about it. */
function resolveAssets(project, { policy, assetLock, componentCatalog }) {
	if (policy !== "release" && !assetLock) {
		const compositions = project.providers.compositions.map((provider) => ({
			...provider,
			records: provider.records.map((record) => ({
				...record,
				document: {
					...record.document,
					root: withDefaults(record.document.root, componentCatalog)
				}
			}))
		}));
		return {
			project: {
				...project,
				providers: {
					...project.providers,
					compositions
				}
			},
			refusals: []
		};
	}
	const assets = resolveSiteProjectAsset(project, componentCatalog, { lock: assetLock });
	const refuse = (code, message, path = "$.assetLock") => ({
		severity: "blocking",
		code,
		message,
		path
	});
	const refusals = () => {
		if (policy !== "release") return [];
		if (!assets.index.complete) return [refuse("asset-impact-incomplete", `Managed Assets inspection is incomplete. ${assets.index.advisory.map(({ reason }) => reason).join(" ")}`)];
		if (assets.index.advisory.some(({ value }) => value && isImmutableAssetUrl(value))) return [refuse("asset-lock-required", "An immutable Assets URL has no verified lock association.")];
		return assets.index.references.filter(({ ref }) => !assetLock || !resolvePinnedAsset(ref, assetLock)).map(({ location }) => refuse("asset-lock-required", "Required managed Assets must be captured in an exact-version lock before release compilation.", JSON.stringify(location)));
	};
	return {
		project: assets.project,
		refusals: refusals()
	};
}
/**
* Compile a validated, portable SiteProject snapshot into deterministic route
* and linked-JSX manifests. All reads are completed from one detached in-memory
* snapshot; no provider, runtime component, or platform API is imported.
*/
async function compileSiteProject(project, options) {
	const { policy = "release", assetLock, componentCatalog } = options;
	if (assetLock && !validateAssetReferenceLock(assetLock)) return {
		status: "blocked",
		routes: [],
		diagnostics: [{
			severity: "blocking",
			code: "asset-lock-invalid",
			message: "The exact-version Assets lock is invalid.",
			path: "$.assetLock"
		}]
	};
	const assets = resolveAssets(project, {
		policy,
		assetLock,
		componentCatalog
	});
	if (assets.refusals.length) return {
		status: "blocked",
		routes: [],
		diagnostics: assets.refusals
	};
	const adapters = createInMemorySiteProjectAdapters(assets.project);
	const snapshot = adapters.project;
	const active = snapshot.activeSitemap;
	const diagnostics = [];
	const indexedNodes = /* @__PURE__ */ new Map();
	indexNodes(adapters.activeSitemap.document.root, active, indexedNodes);
	const mappingRefs = /* @__PURE__ */ new Map();
	for (const item of adapters.mappings.catalog.list()) mappingRefs.set(item.record, item.ref);
	const preparedByRecord = /* @__PURE__ */ new Map();
	const mappingCompositionCatalog = { async resolve(ref) {
		const record = adapters.compositions.catalog.resolve(ref);
		return record ? {
			status: "resolved",
			record
		} : { status: "not-found" };
	} };
	const mappingContentCatalog = { async resolveModel(ref) {
		const record = adapters.content.catalog.resolveModel(ref);
		return record ? {
			status: "resolved",
			record
		} : { status: "not-found" };
	} };
	const prepareMapping = (mapping) => {
		const cached = preparedByRecord.get(mapping);
		if (cached) return cached;
		const promise = (async () => {
			const ref = mappingRefs.get(mapping) ?? {
				providerId: "",
				recordId: mapping.id
			};
			const modelRef = mapping.document.contentModel;
			const model = adapters.content.catalog.resolveModel(modelRef);
			const entries = model ? adapters.content.catalog.listEntries(modelRef).map((item) => item.record) : [];
			const content = model ? {
				status: "resolved",
				model,
				snapshot: {
					model,
					entries,
					count: entries.length,
					diagnostics: []
				}
			} : { status: "not-found" };
			return {
				ref,
				mapping,
				definition: await resolveMappingDefinition(mapping, {
					content: mappingContentCatalog,
					compositions: mappingCompositionCatalog
				}, componentCatalog),
				content
			};
		})();
		preparedByRecord.set(mapping, promise);
		return promise;
	};
	const owner = (ref) => {
		const record = adapters.content.catalog.resolveEntry(ref);
		const model = adapters.content.catalog.resolveModel({
			providerId: ref.providerId,
			recordId: ref.modelId
		});
		return record && model ? {
			record,
			model
		} : void 0;
	};
	const unfinished = policy === "authoring-preview" && options.unfinishedEntries === true;
	const references = {
		resolveEntry: adapters.content.catalog.resolveEntry,
		includeDrafts: unfinished
	};
	const issueText = (rule, item) => `Rule "${rule.id}" (${item.sourceFieldId ?? item.fieldId ?? rule.document.name}): ${item.message}`;
	const attachmentsByOwner = groupBy(snapshot.collectionAttachments, ({ composition }) => refKey(composition));
	const materializationSources = /* @__PURE__ */ new Map();
	/** Fills the lists of `document` in place: it belongs to the page being compiled. */
	const materializeCollectionAttachments = async (ownerRef, document, routeContext, { enclosing, links }, stack = [], nodeBudget = MAX_MATERIALIZED_NODES) => {
		const ownerKey = refKey(ownerRef);
		if (stack.includes(ownerKey)) {
			diagnostics.push({
				severity: "blocking",
				code: "attachment-cycle",
				message: `Collection attachment cycle: ${[...stack, ownerKey].join(" -> ")}.`,
				path: "$.collectionAttachments",
				...routeContext
			});
			return;
		}
		const sourceNodeCount = countNodes(document.root);
		if (sourceNodeCount > nodeBudget) {
			diagnostics.push({
				severity: "blocking",
				code: "attachment-materialization-limit",
				message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`,
				path: "$.collectionAttachments",
				...routeContext
			});
			return;
		}
		const attachments = attachmentsByOwner.get(ownerKey) ?? [];
		const occupied = /* @__PURE__ */ new Set();
		const occupiedNodeIds = new Set(nodeIds(document.root));
		let total = sourceNodeCount;
		for (const attachment of attachments) {
			const attachmentPath = `$.collectionAttachments[?(@.id==${JSON.stringify(attachment.id)})]`;
			const slotKey = `${attachment.target.nodeId}\u0000${attachment.target.slotId}`;
			if (occupied.has(slotKey)) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-slot-conflict",
					message: "Multiple collection attachments target the same named slot.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			occupied.add(slotKey);
			const targetNode = findCompositionNode(document.root, attachment.target.nodeId);
			const slot = (targetNode ? componentCatalog.get(targetNode.componentId) : void 0)?.slots.find((candidate) => candidate.id === attachment.target.slotId);
			if (!targetNode || !slot) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-target-invalid",
					message: "Collection attachment target node/named slot is unavailable.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			const mapping = adapters.mappings.catalog.resolve(attachment.mapping);
			if (!mapping) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-mapping-not-found",
					message: "Collection attachment Mapping was not found.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			if (mapping.document.mode.kind !== "collection") {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-mapping-not-collection",
					message: "Collection attachment Mapping is not in collection mode.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			const prepared = await prepareMapping(mapping);
			if (prepared.definition.status !== "ready" || !prepared.definition.composition || prepared.content.status !== "resolved") {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-mapping-blocked",
					message: prepared.definition.diagnostics.map((item) => issueText(mapping, item)).join(" ") || "Collection attachment Mapping definition could not be resolved.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			if (prepared.definition.composition.document.binding) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-linked-source-unsupported",
					message: "Collection attachments require a detached Mapping Composition.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			const query = evaluateCollectionQuery({
				model: prepared.content.model,
				providerId: mapping.document.contentModel.providerId,
				entries: prepared.content.snapshot.entries,
				enclosing,
				owner,
				unfinished,
				query: {
					...mapping.document.mode.query,
					publication: policy === "authoring-preview" ? mapping.document.mode.query.publication : "published-only"
				}
			});
			for (const item of query.diagnostics) if (item.severity === "blocking") diagnostics.push({
				severity: "blocking",
				code: `attachment-${item.code}`,
				message: issueText(mapping, item),
				path: attachmentPath,
				...routeContext,
				...item.entryId ? { entry: {
					providerId: mapping.document.contentModel.providerId,
					recordId: item.entryId
				} } : {}
			});
			if (query.status === "blocked") return void 0;
			const roots = [];
			for (const entry of query.entries) {
				const remaining = nodeBudget - total;
				if (countNodes(prepared.definition.composition.document.root) > remaining) {
					diagnostics.push({
						severity: "blocking",
						code: "attachment-materialization-limit",
						message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`,
						path: attachmentPath,
						...routeContext
					});
					return;
				}
				const evaluation = evaluateResolvedMapping(prepared.definition, entry, {
					routeResolver: links,
					references,
					unfinished
				});
				if (evaluation.status !== "ready" || !evaluation.document) {
					diagnostics.push({
						severity: "blocking",
						code: "attachment-entry-mapping-blocked",
						message: evaluation.entryDiagnostics.filter((item) => item.severity === "blocking").map((item) => issueText(mapping, item)).join(" "),
						path: attachmentPath,
						...routeContext,
						entry: {
							providerId: mapping.document.contentModel.providerId,
							recordId: entry.id
						}
					});
					return;
				}
				const nested = !attachmentsByOwner.has(refKey(mapping.document.composition)) ? evaluation.document : await materializeCollectionAttachments(mapping.document.composition, evaluation.document, routeContext, {
					enclosing: [{
						providerId: mapping.document.contentModel.providerId,
						modelId: entry.modelId,
						recordId: entry.id
					}, ...enclosing],
					links
				}, [...stack, ownerKey], remaining);
				if (!nested) return void 0;
				const repeatedCount = countNodes(nested.root);
				if (repeatedCount > remaining) {
					diagnostics.push({
						severity: "blocking",
						code: "attachment-materialization-limit",
						message: `Collection attachment materialization exceeds the ${MAX_MATERIALIZED_NODES.toLocaleString("en-US")} component-node limit.`,
						path: attachmentPath,
						...routeContext
					});
					return;
				}
				const originalIds = nodeIds(nested.root);
				const repeatedIds = originalIds.map((id) => repeatedNodeId(attachment.id, entry.id, id));
				if (new Set(repeatedIds).size !== repeatedIds.length || repeatedIds.some((id) => occupiedNodeIds.has(id))) {
					diagnostics.push({
						severity: "blocking",
						code: "attachment-node-id-conflict",
						message: `Stable repeated node identity for Entry "${entry.id}" conflicts with an authored or generated node.`,
						path: attachmentPath,
						...routeContext,
						entry: {
							providerId: mapping.document.contentModel.providerId,
							recordId: entry.id
						}
					});
					return;
				}
				for (const id of repeatedIds) occupiedNodeIds.add(id);
				const sources = materializationSources.get(routeContext.pathname) ?? {
					all: [],
					byRenderedNode: /* @__PURE__ */ new Map()
				};
				for (const [at, originalNodeId] of originalIds.entries()) {
					const prior = sources.byRenderedNode.get(originalNodeId);
					const source = {
						renderedNodeId: repeatedIds[at],
						providerId: prior?.providerId ?? mapping.document.composition.providerId,
						recordId: prior?.recordId ?? mapping.document.composition.recordId,
						nodeId: prior?.nodeId ?? originalNodeId,
						attachmentId: prior?.attachmentId ?? attachment.id,
						entries: [{
							providerId: mapping.document.contentModel.providerId,
							modelId: entry.modelId,
							recordId: entry.id
						}, ...prior?.entries ?? []]
					};
					sources.all.push(source);
					if (!sources.byRenderedNode.has(source.renderedNodeId)) sources.byRenderedNode.set(source.renderedNodeId, source);
				}
				materializationSources.set(routeContext.pathname, sources);
				renameRepeatedNodes(nested.root, attachment.id, entry.id);
				if (slot.accepts && nested.root.some((node) => !slot.accepts.includes(node.componentId))) {
					diagnostics.push({
						severity: "blocking",
						code: "attachment-slot-incompatible",
						message: `Mapped roots for Entry "${entry.id}" are not accepted by the target slot.`,
						path: attachmentPath,
						...routeContext
					});
					return;
				}
				roots.push(...nested.root);
				total += repeatedCount;
			}
			const existing = targetNode.slots[attachment.target.slotId] ?? [];
			if (slot.cardinality === "single" && existing.length + roots.length > 1) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-slot-cardinality",
					message: "Collection output exceeds the target slot's single cardinality.",
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			if (slot.max !== void 0 && existing.length + roots.length > slot.max) {
				diagnostics.push({
					severity: "blocking",
					code: "attachment-slot-cardinality",
					message: `Collection output exceeds the target slot's maximum of ${slot.max} ${slot.max === 1 ? "child" : "children"}.`,
					path: attachmentPath,
					...routeContext
				});
				return;
			}
			targetNode.slots[attachment.target.slotId] = [...existing, ...roots];
		}
		return document;
	};
	/** A page's own composition, or the template around it, with its lists filled in and its files pinned. It fills `document` in place. */
	const finishedDocument = async (ref, document, { path, ...routeContext }, around, nodeBudget) => {
		const filled = await materializeCollectionAttachments(ref, document, routeContext, around, [], nodeBudget);
		if (!filled || policy !== "release" && !assetLock) return filled;
		const { document: pinned, index } = resolveCompositionAsset(filled, componentCatalog, { lock: assetLock });
		const unresolved = index.references.some((reference) => !assetLock || !resolvePinnedAsset(reference.ref, assetLock));
		if (policy === "release" && (!index.complete || unresolved || index.advisory.some(({ value }) => value && isImmutableAssetUrl(value)))) {
			diagnostics.push({
				severity: "blocking",
				code: "asset-lock-required",
				message: "Materialized Assets is incomplete or absent from the exact-version lock.",
				path,
				...routeContext
			});
			return;
		}
		return pinned;
	};
	const expansion = await expandSitemapRoutes({
		policy,
		document: adapters.activeSitemap.document,
		catalog: {
			async resolveMapping(ref) {
				const record = adapters.mappings.catalog.resolve(ref);
				return record ? {
					status: "resolved",
					record
				} : { status: "not-found" };
			},
			async resolveDefinitionReadiness(mapping) {
				const { mode } = mapping.document;
				if (mode.kind === "collection") {
					const { fromEnclosing, conditions, excludeEnclosing } = mode.query;
					const fieldId = fromEnclosing?.fieldId ?? conditions.find((condition) => condition.operator === "refers-to-enclosing")?.fieldId;
					if (fieldId || excludeEnclosing) return {
						status: "blocked",
						diagnostics: [{
							code: "enclosing-entry-missing",
							message: issueText(mapping, {
								fieldId,
								message: "A list requiring an enclosing Entry cannot supply a Sitemap page."
							})
						}]
					};
				}
				const prepared = await prepareMapping(mapping);
				return prepared.definition.status === "ready" ? { status: "ready" } : {
					status: "blocked",
					diagnostics: prepared.definition.diagnostics
				};
			},
			async resolveContentSnapshot(mapping) {
				return (await prepareMapping(mapping)).content;
			}
		}
	});
	const pagesByEntry = groupBy(expansion.routes, ({ selectedEntry }) => selectedEntry && entryRefKey(selectedEntry));
	const pagesByPath = groupBy(expansion.routes, ({ pathname }) => pathname);
	/** Of an Entry's several pages, a link takes the one under the same Entries as the page at `pathname`. */
	const routeProjectionResolver = (pathname) => ({ resolve(ref) {
		const current = pathname === void 0 ? void 0 : pagesByPath.get(pathname)?.[0];
		const context = current ? [...current.ancestors, {
			nodeId: current.nodeId,
			selectedEntry: current.selectedEntry
		}] : [];
		const candidates = (pagesByEntry.get(entryRefKey(ref)) ?? []).filter((route) => route.ancestors.every((part) => {
			const existing = context.find((item) => item.nodeId === part.nodeId);
			return !existing || sameSitemapEntry(existing.selectedEntry, part.selectedEntry);
		}));
		if (!candidates.length) return { status: "unavailable" };
		if (candidates.length !== 1) return { status: "ambiguous" };
		return {
			status: "resolved",
			href: candidates[0].pathname
		};
	} });
	for (const item of expansion.diagnostics) {
		if (item.severity === "nonblocking") continue;
		const indexed = indexedNodes.get(item.nodeId);
		if (!indexed) continue;
		const source = indexed.node.source;
		const mapping = source.kind === "mapping" ? adapters.mappings.catalog.resolve(source.ref) : void 0;
		diagnostics.push(projectRouteDiagnostic(item, indexed, mapping?.document.contentModel.providerId));
	}
	for (const indexed of indexedNodes.values()) {
		if (indexed.node.source.kind !== "mapping") continue;
		const mapping = adapters.mappings.catalog.resolve(indexed.node.source.ref);
		if (!mapping) continue;
		const prepared = await prepareMapping(mapping);
		for (const item of prepared.definition.diagnostics) diagnostics.push({
			severity: "blocking",
			code: `mapping-${item.code}`,
			message: issueText(mapping, item),
			path: `${mappingSelector(prepared.ref)}["document"]["bindings"]${item.bindingId ? `..[?(@.id==${JSON.stringify(item.bindingId)})]` : ""}`,
			pathname: indexed.pathname,
			nodeId: indexed.node.id
		});
	}
	const occupiedIdsByProvider = /* @__PURE__ */ new Map();
	for (const provider of snapshot.providers.compositions) occupiedIdsByProvider.set(provider.id, new Set(provider.records.map((record) => record.id)));
	const routes = [];
	const wanted = (page) => options.pathname === void 0 || page.pathname === options.pathname;
	for (const expanded of expansion.routes) {
		if (!wanted(expanded)) continue;
		await options.pause?.();
		const indexed = indexedNodes.get(expanded.nodeId);
		if (!indexed) continue;
		const { node } = indexed;
		if (node.source.kind === "unassigned") {
			diagnostics.push({
				severity: "blocking",
				code: "unassigned-page",
				message: "The Sitemap page has no assigned source.",
				path: indexed.path,
				pathname: expanded.pathname,
				nodeId: node.id
			});
			continue;
		}
		let source;
		let localRef;
		let localRecord;
		let localDocument;
		let selectedEntry = expanded.selectedEntry;
		const displayTitle = expanded.displayTitle;
		const links = routeProjectionResolver(expanded.pathname);
		if (node.source.kind === "composition") {
			source = {
				kind: "composition",
				ref: { ...node.source.ref }
			};
			localRef = { ...node.source.ref };
			localRecord = adapters.compositions.catalog.resolve(localRef);
			localDocument = localRecord ? cloneDocument(localRecord.document) : void 0;
			if (!localRecord) diagnostics.push({
				severity: "blocking",
				code: "composition-not-found",
				message: "The assigned Composition was not found.",
				path: `${indexed.path}["source"]["ref"]`,
				pathname: expanded.pathname,
				nodeId: node.id
			});
		} else {
			source = {
				kind: "mapping",
				ref: { ...node.source.ref }
			};
			const mapping = adapters.mappings.catalog.resolve(node.source.ref);
			if (!mapping) continue;
			const prepared = await prepareMapping(mapping);
			const definition = prepared.definition;
			if (definition.status !== "ready" || !definition.composition || prepared.content.status !== "resolved") continue;
			localRef = { ...mapping.document.composition };
			localRecord = definition.composition;
			let entry;
			if (node.source.route.kind === "single") {
				if (prepared.content.snapshot.entries.length !== 1) {
					diagnostics.push({
						severity: "blocking",
						code: "single-entry-count",
						message: `Single route Mapping requires exactly one Entry; found ${prepared.content.snapshot.entries.length}.`,
						path: mappingSelector(prepared.ref),
						pathname: expanded.pathname,
						nodeId: node.id
					});
					continue;
				}
				entry = prepared.content.snapshot.entries[0];
			} else entry = prepared.content.snapshot.entries.find((candidate) => candidate.id === expanded.entryId);
			if (!entry) {
				const missingEntry = expanded.entryId ? {
					providerId: mapping.document.contentModel.providerId,
					recordId: expanded.entryId
				} : void 0;
				diagnostics.push({
					severity: "blocking",
					code: "entry-not-found",
					message: "The route Entry was not found in the prepared Content snapshot.",
					path: indexed.path,
					pathname: expanded.pathname,
					nodeId: node.id,
					...missingEntry ? { entry: missingEntry } : {}
				});
				continue;
			}
			selectedEntry = {
				providerId: mapping.document.contentModel.providerId,
				modelId: entry.modelId,
				recordId: entry.id
			};
			const evaluation = evaluateResolvedMapping(definition, entry, {
				routeResolver: links,
				references,
				unfinished
			});
			for (const item of evaluation.entryDiagnostics.filter((candidate) => candidate.severity === "blocking")) diagnostics.push({
				severity: "blocking",
				code: `mapping-${item.code}`,
				message: issueText(mapping, item),
				path: entrySelector(selectedEntry),
				pathname: expanded.pathname,
				nodeId: node.id,
				entry: selectedEntry
			});
			if (evaluation.status !== "ready" || !evaluation.document) continue;
			localDocument = evaluation.document;
		}
		if (!localRecord || !localDocument) continue;
		const at = {
			path: indexed.path,
			pathname: expanded.pathname,
			nodeId: node.id
		};
		localDocument = await finishedDocument(localRef, localDocument, at, {
			enclosing: pageEntries({
				ancestors: expanded.ancestors,
				selectedEntry
			}),
			links
		});
		if (!localDocument) continue;
		const providerId = localRef.providerId;
		const cycle = bindingCycle(providerId, localRef.recordId, {
			...localRecord,
			document: localDocument
		}, (ref) => adapters.compositions.catalog.resolve(ref));
		if (cycle) {
			diagnostics.push({
				severity: "blocking",
				code: "template-binding-cycle",
				message: `Composition binding cycle: ${cycle.join(" -> ")}.`,
				path: `${compositionSelector(localRef)}["document"]["binding"]`,
				pathname: expanded.pathname,
				nodeId: node.id,
				...selectedEntry ? { entry: selectedEntry } : {}
			});
			continue;
		}
		const occupiedIds = occupiedIdsByProvider.get(providerId) ?? /* @__PURE__ */ new Set();
		occupiedIdsByProvider.set(providerId, occupiedIds);
		const routeRecordId = routeIdentity(snapshot, expanded, active, occupiedIds);
		const routeRecord = {
			...localRecord,
			id: routeRecordId,
			document: {
				...localDocument,
				id: routeRecordId
			}
		};
		const templates = dependencyClosure(providerId, routeRecord, (ref) => adapters.compositions.catalog.resolve(ref));
		const dependencies = [];
		for (const record of templates) {
			const ref = {
				providerId,
				recordId: record.id
			};
			if (!attachmentsByOwner.has(refKey(ref))) {
				dependencies.push(record);
				continue;
			}
			const document = await finishedDocument(ref, cloneDocument(record.document), at, {
				enclosing: [],
				links: routeProjectionResolver()
			}, MAX_MATERIALIZED_NODES - countNodes(localDocument.root));
			if (document) dependencies.push({
				...record,
				document
			});
		}
		if (dependencies.length !== templates.length) continue;
		let resolution;
		let linkedSource;
		if (routeRecord.document.binding) {
			const direct = dependencies.find((record) => record.id === routeRecord.document.binding.sourceRecordId);
			if (!direct) {
				diagnostics.push({
					severity: "blocking",
					code: "template-source-not-found",
					message: "The linked Global template source was not found.",
					path: `${compositionSelector(localRef)}["document"]["binding"]`,
					pathname: expanded.pathname,
					nodeId: node.id,
					...selectedEntry ? { entry: selectedEntry } : {}
				});
				continue;
			}
			resolution = resolveGlobalTemplate({
				consumer: routeRecord,
				source: direct,
				manifest: componentCatalog
			});
			if (resolution.status !== "resolved") {
				diagnostics.push({
					severity: "blocking",
					code: `template-${resolution.status}`,
					message: resolutionMessage(resolution),
					path: `${compositionSelector(localRef)}["document"]["binding"]`,
					pathname: expanded.pathname,
					nodeId: node.id,
					...selectedEntry ? { entry: selectedEntry } : {}
				});
				continue;
			}
			const materialized = materializeGlobalTemplateView(routeRecord, resolution);
			if (materialized.status !== "resolved") {
				diagnostics.push({
					severity: "blocking",
					code: "template-materialization-failed",
					message: "The linked Global template could not be materialized.",
					path: `${compositionSelector(localRef)}["document"]["binding"]`,
					pathname: expanded.pathname,
					nodeId: node.id,
					...selectedEntry ? { entry: selectedEntry } : {}
				});
				continue;
			}
			linkedSource = {
				ref: {
					providerId,
					recordId: direct.id
				},
				outlet: {
					id: resolution.outlet.id,
					label: resolution.outlet.label,
					target: { ...resolution.outlet.target }
				},
				document: materialized.sourceDocument
			};
		}
		const resolutions = resolution ? /* @__PURE__ */ new Map([[routeRecordId, resolution]]) : void 0;
		const batch = planLinkedJsxModules({
			allowUnresolvedAssetDownloads: policy === "authoring-preview",
			checkOnly: options.withoutSource,
			manifest: componentCatalog,
			records: [...dependencies, routeRecord],
			...resolutions ? { resolutions } : {},
			moduleSpecifier: (recordId) => moduleSpecifier(providerId, routeRecordId, recordId)
		});
		const blocked = batch.records.find((plan) => plan.status === "blocked");
		if (blocked?.status === "blocked") {
			const code = blocked.diagnostic.kind === "dependency" ? blocked.diagnostic.code : "jsx-generation-failed";
			diagnostics.push({
				severity: "blocking",
				code,
				message: `JSX module generation failed for Composition "${blocked.recordId}".`,
				path: compositionSelector(blocked.recordId === routeRecordId ? localRef : {
					providerId,
					recordId: blocked.recordId
				}),
				pathname: expanded.pathname,
				nodeId: node.id,
				...selectedEntry ? { entry: selectedEntry } : {}
			});
			continue;
		}
		const modules = options.withoutSource ? [] : batch.records.filter((plan) => plan.status === "generated").map(asModule).sort(compareModules);
		routes.push({
			...materializationSources.has(expanded.pathname) ? { materializationSources: materializationSources.get(expanded.pathname).all } : {},
			pathname: expanded.pathname,
			displayTitle,
			ancestors: expanded.ancestors,
			sitemapNode: {
				id: node.id,
				path: indexed.path
			},
			source,
			...selectedEntry ? { selectedEntry } : {},
			composition: {
				local: localRef,
				routeRecordId,
				document: localDocument,
				...linkedSource ? { linkedSource } : {}
			},
			modules
		});
	}
	routes.sort(compareRoutes);
	const modulesBySpecifier = /* @__PURE__ */ new Map();
	for (const route of routes) for (const module of route.modules) {
		const previous = modulesBySpecifier.get(module.moduleSpecifier);
		if (!previous) modulesBySpecifier.set(module.moduleSpecifier, module);
		else if (previous.code !== module.code || previous.kind !== module.kind || previous.recordId !== module.recordId) diagnostics.push({
			severity: "blocking",
			code: "module-plan-conflict",
			message: `Module specifier ${JSON.stringify(module.moduleSpecifier)} was planned with different code.`,
			path: compositionSelector(route.composition.local),
			pathname: route.pathname,
			nodeId: route.sitemapNode.id,
			...route.selectedEntry ? { entry: route.selectedEntry } : {}
		});
	}
	diagnostics.sort(compareDiagnostics);
	const made = new Set(routes.map(({ sitemapNode, pathname }) => `${sitemapNode.id}\u0000${pathname}`));
	const navigation = resolveSitemapNavigation(adapters.activeSitemap.document.navigation, expansion.routes.filter((page) => !wanted(page) || made.has(`${page.nodeId}\u0000${page.pathname}`)));
	for (const item of navigation.diagnostics) diagnostics.push({
		severity: "blocking",
		code: item.code,
		message: item.message,
		path: `${selector("sitemaps", active.providerId, "records", active.recordId)}["document"]["navigation"][${JSON.stringify(item.menu)}][?(@.id==${JSON.stringify(item.itemId)})]`
	});
	diagnostics.sort(compareDiagnostics);
	if (diagnostics.length > 0) return {
		status: "blocked",
		routes,
		diagnostics
	};
	return {
		status: "ready",
		build: {
			projectId: snapshot.id,
			navigation,
			activeSitemap: { ...active },
			routes,
			modules: [...modulesBySpecifier.values()].sort(compareModules)
		},
		diagnostics: []
	};
}
// src/site-project/rendered/targets.ts
/** Namespace a compiled route's node IDs the way a host document renders them, and list every rendered target. Props are shared with the route. */
function renderedRoute(route) {
	const { local, document, linkedSource: linked } = route.composition;
	const targets = [];
	const sources = groupBy(route.materializationSources ?? [], ({ renderedNodeId }) => renderedNodeId);
	const visit = (nodes, owner, parent, slot, prefix) => {
		const seen = /* @__PURE__ */ new Set();
		const walk = (children, parentId, slotId) => children.map((node) => {
			const canonicalId = node.id;
			if (seen.has(canonicalId)) throw new Error(`Ambiguous rendered target within owner: ${canonicalId}`);
			seen.add(canonicalId);
			const source = sources.get(canonicalId)?.[0];
			const id = `${prefix}${canonicalId}`;
			const entries = source ? source.entries : route.source.kind === "mapping" && route.selectedEntry && owner.providerId === local.providerId && owner.recordId === local.recordId ? [route.selectedEntry] : [];
			targets.push({
				renderedNodeId: id,
				providerId: source?.providerId ?? owner.providerId,
				recordId: source?.recordId ?? owner.recordId,
				nodeId: source?.nodeId ?? canonicalId,
				componentId: node.componentId,
				parentRenderedNodeId: parentId,
				slotId,
				props: node.props,
				entries
			});
			return {
				...node,
				id,
				slots: Object.fromEntries(Object.entries(node.slots).map(([childSlot, descendants]) => [childSlot, walk(descendants, id, childSlot)]))
			};
		});
		return walk(nodes, parent, slot);
	};
	const linkedSource = linked && renamedTemplate(linked, visit(linked.document.root, linked.ref, null, null, "host-source-"));
	const root = visit(document.root, local, linkedSource?.outlet.target.parentId ?? null, linkedSource?.outlet.target.slotId ?? null, linkedSource ? "host-local-" : "");
	const byId = new Map(targets.map((target) => [target.renderedNodeId, target]));
	for (const target of targets) {
		if (!target.entries.length) continue;
		const parent = byId.get(target.parentRenderedNodeId);
		if (!parent || parent.entries.length || parent.providerId !== local.providerId || parent.recordId !== local.recordId) continue;
		const grandparent = byId.get(parent.parentRenderedNodeId);
		target.placement = {
			providerId: parent.providerId,
			recordId: parent.recordId,
			nodeId: parent.nodeId,
			parentNodeId: grandparent?.nodeId ?? null,
			slotId: parent.slotId
		};
	}
	return {
		route: {
			...route,
			composition: {
				...route.composition,
				document: {
					...document,
					root
				},
				...linkedSource ? { linkedSource } : {}
			}
		},
		targets
	};
}
/** Delivery verifies the outlet against the template's own record, so both take the new name. */
function renamedTemplate(linked, root) {
	const { publication } = linked.document;
	const { target } = linked.outlet;
	const renamed = {
		...target,
		parentId: `host-source-${target.parentId}`
	};
	const published = publication?.kind === "global-template" && publication.outlet.target.parentId === target.parentId ? { publication: {
		...publication,
		outlet: {
			...publication.outlet,
			target: {
				...publication.outlet.target,
				parentId: renamed.parentId
			}
		}
	} } : {};
	return {
		...linked,
		outlet: {
			...linked.outlet,
			target: renamed
		},
		document: {
			...linked.document,
			...published,
			root
		}
	};
}
// src/content/validation.ts
function freeze(value) {
	if (value && typeof value === "object") {
		Object.freeze(value);
		for (const child of Object.values(value)) freeze(child);
	}
	return value;
}
async function validateContentPolicy(policy, input, checkEpoch = true) {
	if (!policy) return [];
	const fields = input.model.document.fields.filter((field) => input.purpose === "publish" || !input.previous || JSON.stringify(input.entry.values[field.id]) !== JSON.stringify(input.previous.values[field.id]));
	if (!fields.length) return [];
	if (checkEpoch) await policy.assertCurrent?.();
	const issues = [];
	for (const field of fields) {
		const value = input.entry.values[field.id], previousValue = input.previous?.values[field.id];
		const result = policy.validateContentField(freeze(structuredClone({
			providerId: input.providerId,
			model: input.model,
			entry: input.entry,
			field,
			value,
			previousValue,
			purpose: input.purpose
		})));
		if (result && typeof result.then === "function") {
			Promise.resolve(result).catch(() => void 0);
			throw new Error("Content validation module returned invalid diagnostics: async validators are unsupported.");
		}
		if (!Array.isArray(result) || result.some((issue) => !issue || typeof issue !== "object" || Object.keys(issue).some((key) => !["code", "message"].includes(key)) || typeof issue.code !== "string" || !issue.code.trim() || issue.code.length > 120 || typeof issue.message !== "string" || !issue.message.trim() || issue.message.length > 4e3)) throw new Error("Content validation module returned invalid diagnostics.");
		issues.push(...result.map((issue) => ({
			fieldId: field.id,
			code: issue.code,
			message: issue.message
		})));
	}
	if (checkEpoch) await policy.assertCurrent?.();
	return issues;
}
// src/content/library/types.ts
var CONTENT_PROVIDERS = { filesystem: {
	id: "content-filesystem",
	label: "Project files"
} };
var ContentPersistenceError = class extends Error {
	operation;
	code;
	retryable;
	name = "ContentPersistenceError";
	/** What the site's own rules refused, value by value; empty for every other failure. */
	issues;
	constructor(operation, code, message, retryable, { issues = [], ...options } = {}) {
		super(message, options);
		this.operation = operation;
		this.code = code;
		this.retryable = retryable;
		this.issues = issues;
	}
	/**
	* Structured context the shared file-provider transport forwards verbatim.
	* `retryable` is not derivable from the code alone, so it has to cross the
	* wire rather than be re-guessed browser-side.
	*/
	get details() {
		return { retryable: this.retryable };
	}
};
// src/content/library/entries.ts
var CURSOR_PREFIX = "content-entry-v1:";
function encodeContentEntryCursor(entry) {
	return `${CURSOR_PREFIX}${encodeURIComponent(entry.createdAt)}:${encodeURIComponent(entry.id)}`;
}
function invalidCursor(cause) {
	return new ContentPersistenceError("page-entries", "invalid-cursor", "Entry cursor is invalid.", false, { cause });
}
function decodeContentEntryCursor(value) {
	if (value === void 0) return void 0;
	if (!value.startsWith(CURSOR_PREFIX)) throw invalidCursor();
	const parts = value.slice(17).split(":");
	if (parts.length !== 2) throw invalidCursor();
	try {
		const [createdAt, id] = parts.map(decodeURIComponent);
		if (!createdAt || !isSafeRecordId(id) || new Date(createdAt).toISOString() !== createdAt) throw new Error("invalid");
		return {
			createdAt,
			id
		};
	} catch (error) {
		throw invalidCursor(error);
	}
}
/**
* Newest first, with the id breaking a shared `createdAt`. This is the total
* order the cursor walks, so two entries created in the same millisecond still
* have one stable position relative to each other across page boundaries.
*
* It compares code units rather than reusing `compareContentEntriesNewestFirst`,
* which sorts with `localeCompare`. A cursor is a "strictly older than" test on
* the raw strings, so a locale-aware sort could order two entries differently
* from the cursor that walks past them and silently skip or repeat one.
*/
function compareContentEntriesForPaging(a, b) {
	if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
	return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}
/** True when the entry sorts strictly after the cursor in the paging order. */
function isAfterContentEntryCursor(entry, cursor) {
	if (cursor === void 0) return true;
	return entry.createdAt < cursor.createdAt || entry.createdAt === cursor.createdAt && entry.id < cursor.id;
}
/** Undefined when the entry is a legitimate instance of the model. */
function contentEntrySemanticIssue(entry, model) {
	if (entry.modelId !== model.id) return `Entry refers to missing model "${entry.modelId}".`;
	const fields = new Map(model.document.fields.map((field) => [field.id, field]));
	for (const [fieldId, value] of Object.entries(entry.values)) {
		const field = fields.get(fieldId);
		if (!field) return `Entry value refers to unknown field "${fieldId}".`;
		if (!isValueValidForField(field, value)) return `Entry value for field "${field.key}" does not match ${field.kind}.`;
	}
}
function assertContentEntryMatchesModel(entry, model, operation) {
	const issue = contentEntrySemanticIssue(entry, model);
	if (issue) throw new ContentPersistenceError(operation, "validation", issue, false);
}
// src/content/library/publication.ts
function canonical(value) {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
	return JSON.stringify(value);
}
/** Exact canonical content fingerprint, collision-free (not a cryptographic hash). */
function contentEntryDigest(entry) {
	return canonical({
		id: entry.id,
		modelId: entry.modelId,
		createdAt: entry.createdAt,
		values: entry.values
	});
}
// src/content/storage/filesystem/types.ts
/** `model-<id>.json` and `entry-<id>.json` share one record-id namespace. */
var CONTENT_MODEL_RECORD_PREFIX = "model-";
var CONTENT_ENTRY_RECORD_PREFIX = "entry-";
var CONTENT_META_RECORD_ID = "meta";
/**
* Working history and edit receipts live beside the records they describe, so
* every commit carries them forward and no generation swap can drop them. They
* add record kinds without changing the layout marker: an existing workspace
* opens as it is, and its history begins with its first edit.
*/
var CONTENT_REVISION_RECORD_PREFIX = "revision-";
var CONTENT_RECEIPT_RECORD_PREFIX = "receipt-";
/**
* The provider's exact-physical-shape check.
*
* A directory of JSON documents cannot be interrogated for its keys and
* uniqueness, so the layout it was written with is recorded once, in the domain
* metadata document, and compared on every open. A store whose marker differs is refused
* with `unsupported-version`: the records are preserved exactly as found and
* nothing is re-shaped to fit the current expectation.
*/
var CONTENT_FILESYSTEM_LAYOUT = Object.freeze({
	layoutVersion: 1,
	modelRecordPrefix: CONTENT_MODEL_RECORD_PREFIX,
	entryRecordPrefix: CONTENT_ENTRY_RECORD_PREFIX,
	modelRecordSchemaVersion: 1,
	entryRecordSchemaVersion: 1,
	entryOrder: "modelId-createdAt-id"
});
// src/content/storage/filesystem/transactional-store.ts
var DEFAULT_PAGE_SIZE = 50;
var MAX_PAGE_SIZE = 200;
var META_KEYS = [
	"layout",
	"mutationToken",
	"activationGeneration"
];
function contentError(operation, code, message, cause) {
	return new ContentPersistenceError(operation, code, message, code === "read-failed" || code === "write-failed" || code === "conflict" || code === "transaction-failed", cause === void 0 ? void 0 : { cause });
}
function parseRecord({ id, json }, operation) {
	try {
		return JSON.parse(json);
	} catch (cause) {
		throw contentError(operation, "blocked", `Content record "${id}" is not valid JSON. It was preserved; explicit recovery is required.`, cause);
	}
}
function decodeMarker(record, operation) {
	if (record === void 0) throw contentError(operation, "unsupported-version", "Content storage has no layout marker. Records are preserved; explicit recovery is required.");
	const meta = parseRecord(record, operation);
	if (!isPlainObject(meta) || Object.keys(meta).sort().join(",") !== META_KEYS.slice().sort().join(",") || !sameLayout$2(meta.layout) || !Number.isSafeInteger(meta.mutationToken) || meta.mutationToken < 0 || !Number.isSafeInteger(meta.activationGeneration) || meta.activationGeneration < 0) throw contentError(operation, "unsupported-version", "Content storage layout marker is missing or unsupported. Records are preserved; explicit recovery is required.");
	return {
		mutationToken: meta.mutationToken,
		activationGeneration: meta.activationGeneration
	};
}
/** The store's current token, for a reader that asks only for the marker record (`CONTENT_META_RECORD_ID`). */
function contentTokenOf(marker) {
	return decodeMarker(marker, "read-all").mutationToken;
}
/** A plan's own refusal, rethrown unchanged instead of becoming a transaction failure. */
var PlanRefusal = class {
	reason;
	constructor(reason) {
		this.reason = reason;
	}
};
/**
* Thrown by a plan that decided nothing should be written. Throwing is what
* guarantees it: the record store writes nothing at all when a plan throws, so
* a no-op mutation cannot advance the token or leave a staged generation.
*/
var UnchangedContent = class {
	snapshot;
	value;
	constructor(snapshot, value) {
		this.snapshot = snapshot;
		this.value = value;
	}
};
function modelRecordId(id) {
	return `${CONTENT_MODEL_RECORD_PREFIX}${id}`;
}
function revisionRecordId(id) {
	return `${CONTENT_REVISION_RECORD_PREFIX}${id}`;
}
function entryRecordId(id) {
	return `${CONTENT_ENTRY_RECORD_PREFIX}${id}`;
}
function envelope$2(id, value) {
	return {
		id,
		json: `${JSON.stringify(value, null, 2)}\n`
	};
}
function sameLayout$2(value) {
	return JSON.stringify(value) === JSON.stringify(CONTENT_FILESYSTEM_LAYOUT);
}
function compareById$2(a, b) {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function rawId$2(raw, fallback) {
	return raw !== null && typeof raw === "object" && "id" in raw && typeof raw.id === "string" ? raw.id : fallback;
}
function assertStorableId$2(operation, kind, id) {
	if (!isSafeRecordId(id) || id.length > 122) throw contentError(operation, "validation", `A Content ${kind} id must be a path-safe id of at most 122 characters.`);
}
var TransactionalContentStore = class {
	records;
	now;
	revisionProvenance;
	validationPolicy;
	provider = CONTENT_PROVIDERS.filesystem;
	transactionScope = "provider";
	/** Content's token at the record store's own token, which every commit replaces. */
	lastRead;
	constructor(records, now, revisionProvenance, validationPolicy) {
		this.records = records;
		this.now = now;
		this.revisionProvenance = revisionProvenance;
		this.validationPolicy = validationPolicy;
	}
	static async fromRecords(records, now = () => (/* @__PURE__ */ new Date()).toISOString(), revisionProvenance = {
		actor: null,
		source: "content-store"
	}, validationPolicy) {
		const store = new this(records, now, structuredClone(revisionProvenance), validationPolicy);
		await store.open();
		return store;
	}
	async contentValidationIdentity() {
		await this.validationPolicy?.assertCurrent?.();
		return this.validationPolicy?.identity;
	}
	/** Read-only preflight shared by human and AI editors. Commit repeats it inside the writer. */
	async validateEntryValues(entry, model, previous, purpose = "write") {
		return validateContentPolicy(this.validationPolicy, {
			providerId: this.provider.id,
			entry,
			model,
			previous,
			purpose
		});
	}
	/** What the site's rules say about values nobody saved yet; null without rules. It decides nothing, so the rules' source is not attested here. */
	async checkEntryValues(entry, model, previous) {
		return this.validationPolicy ? validateContentPolicy(this.validationPolicy, {
			providerId: this.provider.id,
			entry,
			model,
			previous,
			purpose: "write"
		}, false) : null;
	}
	get root() {
		return this.records.root;
	}
	/**
	* Stamp the layout marker on a brand-new store, and refuse an existing one
	* whose marker does not match. Refusing at open is the point: a mismatched
	* store is never partially read, and never quietly re-shaped.
	*/
	async open() {
		const snapshot = await this.records.snapshot();
		if (snapshot.records.length > 0) {
			this.decode(snapshot, "initialize");
			return;
		}
		try {
			await this.records.commit((before) => {
				if (before.records.length > 0) throw new UnchangedContent(this.strict(this.decode(before, "initialize"), "initialize"), null);
				return {
					records: [envelope$2(CONTENT_META_RECORD_ID, {
						layout: CONTENT_FILESYSTEM_LAYOUT,
						mutationToken: 0,
						activationGeneration: 0
					})],
					result: null
				};
			});
		} catch (cause) {
			if (!(cause instanceof UnchangedContent)) throw cause;
		}
	}
	decode(snapshot, operation) {
		const meta = decodeMarker(snapshot.records.find((record) => record.id === CONTENT_META_RECORD_ID), operation);
		const models = [];
		const entries = [];
		const revisions = [];
		const receipts = /* @__PURE__ */ new Map();
		for (const record of snapshot.records) {
			if (record.id === "meta") continue;
			const raw = parseRecord(record, operation);
			if (record.id.startsWith("revision-")) {
				if (!isRevision(raw) || revisionRecordId(raw.id) !== record.id) throw contentError(operation, "blocked", `Content history record "${record.id}" is malformed. It was preserved; explicit recovery is required.`);
				revisions.push(raw);
			} else if (record.id.startsWith("receipt-")) {
				if (!isReceipt(raw)) throw contentError(operation, "blocked", `Content receipt "${record.id}" is malformed. It was preserved; explicit recovery is required.`);
				receipts.set(record.id, raw);
			} else if (record.id.startsWith("model-")) {
				const id = record.id.slice(CONTENT_MODEL_RECORD_PREFIX.length);
				models.push({
					id,
					raw,
					loaded: loadContentModelRecord(raw)
				});
			} else if (record.id.startsWith("entry-")) {
				const id = record.id.slice(CONTENT_ENTRY_RECORD_PREFIX.length);
				entries.push({
					id,
					raw,
					loaded: loadContentEntryRecord(raw)
				});
			} else throw contentError(operation, "unsupported-version", `Content storage holds a record outside the declared layout: ${record.id}`);
		}
		return {
			...meta,
			models: models.sort(compareById$2),
			entries: entries.sort(compareById$2),
			revisions: revisions.sort((a, b) => a.sequence - b.sequence || compareById$2(a, b)),
			receipts
		};
	}
	/** Every record must load; a snapshot is all-or-nothing. */
	strict(decoded, operation) {
		const models = decoded.models.map((record) => {
			if (record.loaded.status !== "loaded") throw contentError(operation, "validation", "The stored Content model is invalid and was preserved.");
			return record.loaded.record;
		});
		const entries = decoded.entries.map((record) => {
			if (record.loaded.status !== "loaded") throw contentError(operation, "validation", "Content storage contains an invalid Entry and it was preserved.");
			return record.loaded.record;
		});
		return {
			providerId: this.provider.id,
			mutationToken: decoded.mutationToken,
			models,
			entries
		};
	}
	async read(operation) {
		const records = await this.records.snapshot();
		const decoded = this.decode(records, operation);
		const snapshot = this.strict(decoded, operation);
		this.lastRead = {
			records: records.mutationToken,
			content: snapshot.mutationToken
		};
		return {
			decoded,
			snapshot
		};
	}
	model(snapshot, id, operation) {
		const model = snapshot.models.find((candidate) => candidate.id === id);
		if (!model) throw contentError(operation, "not-found", "Content model was not found.");
		return model;
	}
	validateSnapshot(snapshot, operation) {
		const graph = buildContentGraphIndex([snapshot]);
		if (graph.diagnostics.some((issue) => issue.code === "missing-provider")) throw contentError(operation, "unsupported-transaction", "The filesystem provider cannot atomically validate or protect references to another Content provider.");
		const issue = graph.diagnostics.find((issue) => issue.code !== "incomplete");
		if (!issue) return;
		throw contentError(operation, issue.code === "single-cardinality" ? "single-cardinality" : issue.code === "missing-entry" ? "reference-in-use" : issue.code === "missing-model" || issue.code === "invalid-inverse" ? "dependency-in-use" : "validation", issue.message);
	}
	assertLocalSchema(model, operation) {
		if (traverseContentSchema(model.document.fields).some(({ schema }) => (schema.kind === "reference" || schema.kind === "reference-list") && schema.target.providerId !== this.provider.id) || model.document.presentation?.inverses.some((inverse) => inverse.source.providerId !== this.provider.id)) throw contentError(operation, "unsupported-transaction", "This provider cannot coordinate foreign Content relations atomically.");
	}
	/**
	* Run one whole mutation.
	*
	* `plan` sees the complete validated before-state and returns the complete
	* after-state. Both halves are validated inside the same commit, so a
	* mutation that would leave an invalid graph — in either direction — writes
	* nothing at all.
	*/
	async mutate(operation, plan, options = {}) {
		try {
			return await this.records.commit(async (context) => {
				const decoded = this.decode(context, operation);
				const before = this.strict(decoded, operation);
				if (options.validateBefore !== false) this.validateSnapshot(before, operation);
				if (options.expectedMutationToken !== void 0 && options.expectedMutationToken !== before.mutationToken) throw contentError(operation, "conflict", "Content changed since the mutation was prepared.");
				let planned;
				try {
					planned = await plan(before, decoded);
				} catch (refusal) {
					throw refusal instanceof UnchangedContent || refusal instanceof ContentPersistenceError ? refusal : new PlanRefusal(refusal);
				}
				const token = before.mutationToken;
				if (token >= Number.MAX_SAFE_INTEGER) throw contentError(operation, "write-failed", "Content mutation token is exhausted.");
				const proposed = {
					providerId: this.provider.id,
					mutationToken: token + 1,
					models: [...planned.models].sort(compareById$2),
					entries: [...planned.entries].sort(compareById$2)
				};
				this.validateSnapshot(proposed, operation);
				try {
					await this.validationPolicy?.assertCurrent?.();
					for (const entry of proposed.entries) {
						const previous = before.entries.find((value) => value.id === entry.id && value.modelId === entry.modelId);
						const model = proposed.models.find((value) => value.id === entry.modelId);
						const publishing = previous?.lifecycle !== "published" && entry.lifecycle === "published";
						const priorModel = before.models.find((value) => value.id === model.id);
						if (!publishing && previous && sameJson(previous.values, entry.values) && sameJson(priorModel, model)) continue;
						const known = sameJson(priorModel, model) ? previous ?? {
							...entry,
							values: {}
						} : void 0;
						const issues = await validateContentPolicy(this.validationPolicy, {
							providerId: this.provider.id,
							entry,
							model,
							previous: known,
							purpose: publishing ? "publish" : "write"
						}, false);
						if (issues.length) throw new ContentPersistenceError(operation, "validation", issues.map((issue) => `${this.provider.id}/${entry.modelId}/${entry.id}/${issue.fieldId}: ${issue.message}`).join("; "), false, { issues: issues.map(({ fieldId, message }) => ({
							entry: {
								modelId: entry.modelId,
								recordId: entry.id
							},
							fieldId,
							message
						})) });
					}
					await this.validationPolicy?.assertCurrent?.();
				} catch (error) {
					if (error instanceof ContentPersistenceError) throw error;
					throw contentError(operation, "validation", error instanceof Error ? error.message : "Host Content validation failed.");
				}
				this.assertStoredKindsSurvive(before, proposed, operation);
				const next = {
					...proposed,
					entries: this.stampGenerations(before, proposed.entries, token, operation, planned.publishes)
				};
				const activationGeneration = planned.activationGeneration ?? decoded.activationGeneration;
				const appended = planned.discardHistory ? [] : this.revisionsFor(decoded, before, next.entries, operation, planned.revision);
				const revisions = planned.discardHistory ? [] : [...decoded.revisions, ...appended];
				const receipts = new Map(planned.discardHistory ? [] : decoded.receipts);
				let receipt;
				if (planned.receipt) {
					const edited = planned.receipt.value.entry.recordId;
					const revisionId = appended.filter((revision) => revision.entry.recordId === edited).at(-1)?.id ?? latestRevision(revisions, edited)?.id ?? null;
					receipt = {
						...planned.receipt.value,
						revisionId,
						mutationToken: next.mutationToken
					};
					receipts.set(planned.receipt.recordId, receipt);
				}
				return {
					records: [
						envelope$2(CONTENT_META_RECORD_ID, {
							layout: CONTENT_FILESYSTEM_LAYOUT,
							mutationToken: next.mutationToken,
							activationGeneration
						}),
						...next.models.map((model) => {
							assertStorableId$2(operation, "model", model.id);
							return envelope$2(modelRecordId(model.id), model);
						}),
						...next.entries.map((entry) => {
							assertStorableId$2(operation, "Entry", entry.id);
							return envelope$2(entryRecordId(entry.id), entry);
						}),
						...revisions.map((revision) => envelope$2(revisionRecordId(revision.id), revision)),
						...[...receipts].map(([id, receipt]) => envelope$2(id, receipt))
					],
					result: {
						snapshot: next,
						value: planned.value,
						...receipt ? { receipt } : {}
					}
				};
			}, options.signal === void 0 ? {} : { signal: options.signal });
		} catch (cause) {
			if (cause instanceof UnchangedContent) return {
				snapshot: cause.snapshot,
				value: cause.value
			};
			if (cause instanceof ContentPersistenceError) throw cause;
			if (cause instanceof PlanRefusal) throw cause.reason;
			throw contentError(operation, "transaction-failed", `The Content ${operation} transaction did not complete.`, cause);
		}
	}
	/** A nested field kind cannot change while a stored entry supplies a value at that path. */
	assertStoredKindsSurvive(before, next, operation) {
		for (const oldModel of before.models) {
			const nextModel = next.models.find((model) => model.id === oldModel.id);
			if (!nextModel) continue;
			const nextKinds = new Map(traverseContentSchema(nextModel.document.fields).map(({ schema, path }) => [JSON.stringify(path), schema.kind]));
			for (const oldEntry of before.entries.filter((entry) => entry.modelId === oldModel.id)) for (const { schema, path } of traverseContentValues(oldModel, oldEntry)) {
				const key = JSON.stringify(path.map((part) => typeof part === "number" ? "[]" : part));
				const nextKind = nextKinds.get(key);
				if (nextKind !== void 0 && nextKind !== schema.kind) throw contentError(operation, "field-in-use", "Stored nested field kinds cannot change while entries use them.");
			}
		}
	}
	/**
	* Identity and creation time are immutable, publication is reserved to
	* activation reconciliation and an explicit `publish-entry`, and every entry
	* that actually changed carries the new mutation token as its generation.
	*/
	stampGenerations(before, entries, token, operation, publishes = /* @__PURE__ */ new Set()) {
		const previous = new Map(before.entries.map((entry) => [entry.id, entry]));
		return entries.map((entry) => {
			const old = previous.get(entry.id);
			if (old && (old.modelId !== entry.modelId || old.createdAt !== entry.createdAt)) throw contentError(operation, "validation", "Entry identity and creation time are immutable.");
			if (operation !== "seed" && operation !== "reconcile-publication" && !publishes.has(entry.id) && entry.lifecycle === "published" && old?.lifecycle !== "published") throw contentError(operation, "validation", "Saving cannot publish an entry; activation reconciliation is required.");
			return JSON.stringify(old) === JSON.stringify(entry) ? entry : {
				...entry,
				generation: token + 1
			};
		});
	}
	/**
	* The revisions one commit appends: an `initial` revision of the prior values
	* when a changed Entry has no history yet, then one revision per Entry whose
	* values changed. Seeding and publication reconciliation never change values
	* through an edit, so they append nothing.
	*/
	revisionsFor(decoded, before, entries, operation, revision) {
		if (operation === "seed" || operation === "reconcile-publication" || operation === "clear") return [];
		const previous = new Map(before.entries.map((entry) => [entry.id, entry]));
		const appended = [];
		const ids = new Set(decoded.revisions.map((item) => item.id));
		const nextId = () => {
			let id = globalThis.crypto.randomUUID();
			while (ids.has(id)) id = globalThis.crypto.randomUUID();
			ids.add(id);
			return id;
		};
		const createdAt = this.clock(operation);
		for (const entry of entries) {
			const old = previous.get(entry.id);
			if (old && sameJson(old.values, entry.values)) continue;
			const ref = {
				providerId: this.provider.id,
				modelId: entry.modelId,
				recordId: entry.id
			};
			let parent = latestRevision(decoded.revisions, entry.id) ?? null;
			if (!parent && old) {
				parent = {
					id: nextId(),
					entry: ref,
					sequence: 1,
					parentId: null,
					values: structuredClone(old.values),
					createdAt: old.updatedAt,
					actor: null,
					source: "existing-content",
					operation: {
						kind: "initial",
						key: null
					}
				};
				appended.push(parent);
			}
			appended.push({
				id: nextId(),
				entry: ref,
				sequence: (parent?.sequence ?? 0) + 1,
				parentId: parent?.id ?? null,
				values: structuredClone(entry.values),
				createdAt,
				actor: structuredClone((revision?.provenance ?? this.revisionProvenance).actor),
				source: (revision?.provenance ?? this.revisionProvenance).source,
				operation: revision?.operation ?? {
					kind: operation === "remove-field" ? "remove-field" : "save",
					key: null
				},
				...revision?.restoredFrom ? { restoredFrom: revision.restoredFrom } : {}
			});
		}
		const remaining = new Set(entries.map((entry) => entry.id));
		for (const old of before.entries) {
			if (remaining.has(old.id)) continue;
			const parent = latestRevision(decoded.revisions, old.id) ?? null;
			if (parent && sameJson(parent.values, old.values)) continue;
			const provenance = revision?.provenance ?? this.revisionProvenance;
			appended.push({
				id: nextId(),
				entry: {
					providerId: this.provider.id,
					modelId: old.modelId,
					recordId: old.id
				},
				sequence: (parent?.sequence ?? 0) + 1,
				parentId: parent?.id ?? null,
				values: structuredClone(old.values),
				createdAt: parent ? createdAt : old.updatedAt,
				actor: parent ? structuredClone(provenance.actor) : null,
				source: parent ? provenance.source : "existing-content",
				operation: {
					kind: parent ? "save" : "initial",
					key: null
				}
			});
		}
		return appended;
	}
	async readAll() {
		return (await this.read("read-all")).snapshot;
	}
	/** The current token. Reads the records only when they changed since this store's last read. */
	async mutationToken() {
		const records = await this.records.mutationToken();
		return this.lastRead?.records === records ? this.lastRead.content : (await this.readAll()).mutationToken;
	}
	async listModels() {
		const scan = await this.scanForInitialization("list-models");
		if (scan.failures.length) throw contentError("list-models", "validation", "Content storage contains records that cannot be listed safely.");
		return scan.models;
	}
	async getModel(id) {
		const { decoded } = await this.read("get-model");
		const record = decoded.models.find((candidate) => candidate.id === id);
		return record === void 0 ? {
			status: "not-found",
			id
		} : record.loaded;
	}
	async countEntries(modelId) {
		const { snapshot } = await this.read("count-entries");
		this.model(snapshot, modelId, "count-entries");
		return snapshot.entries.filter((entry) => entry.modelId === modelId).length;
	}
	async getEntry(id) {
		const { decoded } = await this.read("get-entry");
		const record = decoded.entries.find((candidate) => candidate.id === id);
		if (record === void 0) return {
			status: "not-found",
			id
		};
		const loaded = record.loaded;
		if (loaded.status !== "loaded") return loaded;
		const model = decoded.models.find((candidate) => candidate.id === loaded.record.modelId);
		const issue = model?.loaded.status === "loaded" ? contentEntrySemanticIssue(loaded.record, model.loaded.record) : `Entry refers to unreadable or missing model "${loaded.record.modelId}".`;
		return issue ? {
			status: "invalid",
			issue: {
				code: "invalid-value",
				message: issue
			},
			raw: record.raw
		} : loaded;
	}
	async pageEntries(modelId, options = {}) {
		const limit = options.limit ?? DEFAULT_PAGE_SIZE;
		if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw contentError("page-entries", "validation", `Page limit must be an integer from 1 to ${MAX_PAGE_SIZE}.`);
		const cursor = decodeContentEntryCursor(options.cursor);
		const { snapshot } = await this.read("page-entries");
		const model = this.model(snapshot, modelId, "page-entries");
		const ordered = snapshot.entries.filter((entry) => entry.modelId === modelId && isAfterContentEntryCursor(entry, cursor)).sort(compareContentEntriesForPaging);
		for (const entry of ordered) assertContentEntryMatchesModel(entry, model, "page-entries");
		const page = ordered.slice(0, limit);
		return {
			entries: page,
			...ordered.length > limit ? { nextCursor: encodeContentEntryCursor(page[page.length - 1]) } : {}
		};
	}
	async scanEntries(modelId) {
		const { snapshot } = await this.read("scan-entries");
		const model = this.model(snapshot, modelId, "scan-entries");
		const entries = snapshot.entries.filter((entry) => entry.modelId === modelId).sort(compareContentEntriesForPaging);
		for (const entry of entries) assertContentEntryMatchesModel(entry, model, "scan-entries");
		return {
			model,
			count: entries.length,
			entries,
			diagnostics: entries.flatMap((entry) => diagnoseContentEntryCompleteness(model, entry))
		};
	}
	async scanForInitialization(operation = "initialize") {
		const decoded = this.decode(await this.records.snapshot(), operation);
		const models = [];
		const modelRecords = /* @__PURE__ */ new Map();
		const failures = [];
		decoded.models.forEach((record, index) => {
			if (record.loaded.status === "loaded") {
				models.push(summarizeContentModel(record.loaded.record));
				modelRecords.set(record.loaded.record.id, record.loaded.record);
			} else if (record.loaded.status !== "not-found") failures.push({
				id: rawId$2(record.raw, `model-unknown-${index + 1}`),
				status: record.loaded.status,
				...record.loaded.status === "future-schema" ? { version: record.loaded.foundSchemaVersion } : {}
			});
		});
		const entryRecords = [];
		decoded.entries.forEach((record, index) => {
			if (record.loaded.status === "loaded") {
				entryRecords.push(record.loaded.record);
				const model = modelRecords.get(record.loaded.record.modelId);
				if (!model || contentEntrySemanticIssue(record.loaded.record, model)) failures.push({
					id: record.loaded.record.id,
					status: "invalid"
				});
			} else if (record.loaded.status !== "not-found") failures.push({
				id: rawId$2(record.raw, `entry-unknown-${index + 1}`),
				status: record.loaded.status,
				...record.loaded.status === "future-schema" ? { version: record.loaded.foundSchemaVersion } : {}
			});
		});
		if (!failures.length) {
			const graph = buildContentGraphIndex([{
				providerId: this.provider.id,
				mutationToken: decoded.mutationToken,
				models: [...modelRecords.values()],
				entries: entryRecords
			}]);
			for (const issue of graph.diagnostics) if (issue.code !== "incomplete" && issue.code !== "missing-provider") failures.push({
				id: issue.recordId,
				status: "invalid"
			});
		}
		return {
			models: models.sort(compareContentModelsNewestFirst),
			failures
		};
	}
	async putModel(record) {
		const validation = validateContentModelRecord(record);
		if (!validation.ok) throw contentError("put-model", "validation", validation.issue.message);
		const next = structuredClone(validation.value);
		assertStorableId$2("put-model", "model", next.id);
		this.assertLocalSchema(next, "put-model");
		await this.mutate("put-model", (before) => {
			const existing = before.models.find((model) => model.id === next.id);
			if (existing) {
				const storedEntries = before.entries.filter((entry) => entry.modelId === next.id);
				for (const entry of storedEntries) assertContentEntryMatchesModel(entry, existing, "put-model");
				if (existing.createdAt !== next.createdAt) throw contentError("put-model", "validation", "Content model createdAt is immutable after persistence.");
				if (existing.document.kind !== next.document.kind) throw contentError("put-model", "immutable-kind", "Content model kind is immutable after persistence.");
				const nextFields = new Map(next.document.fields.map((field) => [field.id, field]));
				for (const oldField of existing.document.fields) {
					const replacement = nextFields.get(oldField.id);
					if (!replacement) throw contentError("put-model", "field-removal-required", "Fields must be removed through the destructive removeField operation.");
					if (replacement.kind !== oldField.kind && storedEntries.some((entry) => Object.hasOwn(entry.values, oldField.id))) throw contentError("put-model", "field-in-use", `Field "${oldField.key}" kind is immutable because an Entry stores a value for it.`);
				}
			}
			return {
				models: [...before.models.filter((model) => model.id !== next.id), next],
				entries: before.entries,
				value: void 0
			};
		});
	}
	async deleteModel(id) {
		const { value } = await this.mutate("delete-model", (before) => {
			const model = before.models.find((candidate) => candidate.id === id);
			if (!model) throw new UnchangedContent(before, false);
			for (const entry of before.entries.filter((entry) => entry.modelId === id)) assertContentEntryMatchesModel(entry, model, "delete-model");
			return {
				models: before.models.filter((candidate) => candidate.id !== id),
				entries: before.entries.filter((entry) => entry.modelId !== id),
				value: true
			};
		});
		return value;
	}
	async putEntry(record) {
		const validation = validateContentEntryRecord(record);
		if (!validation.ok) throw contentError("put-entry", "validation", validation.issue.message);
		const next = structuredClone(validation.value);
		assertStorableId$2("put-entry", "Entry", next.id);
		await this.mutate("put-entry", (before) => {
			const model = this.model(before, next.modelId, "put-entry");
			assertContentEntryMatchesModel(next, model, "put-entry");
			const existing = before.entries.find((entry) => entry.id === next.id);
			if (model.document.kind === "single") {
				const count = before.entries.filter((entry) => entry.modelId === next.modelId).length;
				if (!existing && count > 0) throw contentError("put-entry", "single-cardinality", "A Single model permits at most one Entry.");
				if (existing && existing.modelId !== next.modelId) throw contentError("put-entry", "single-cardinality", "Entry identity cannot be moved into a populated Single.");
			}
			if (existing) {
				if (existing.modelId !== next.modelId) throw contentError("put-entry", "validation", "Entry modelId is immutable after persistence.");
				if (existing.createdAt !== next.createdAt) throw contentError("put-entry", "validation", "Entry createdAt is immutable after persistence.");
			}
			const stored = {
				...next,
				lifecycle: existing?.lifecycle ?? next.lifecycle
			};
			return {
				models: before.models,
				entries: [...before.entries.filter((entry) => entry.id !== next.id), stored],
				value: void 0
			};
		});
	}
	async deleteEntry(id) {
		const { value } = await this.mutate("delete-entry", (before) => {
			const entry = before.entries.find((candidate) => candidate.id === id);
			if (!entry) throw new UnchangedContent(before, false);
			assertContentEntryMatchesModel(entry, this.model(before, entry.modelId, "delete-entry"), "delete-entry");
			return {
				models: before.models,
				entries: before.entries.filter((candidate) => candidate.id !== id),
				value: true
			};
		});
		return value;
	}
	async removeField(modelId, fieldId) {
		await this.mutate("remove-field", (before) => {
			const model = this.model(before, modelId, "remove-field");
			if (!model.document.fields.some((field) => field.id === fieldId)) throw contentError("remove-field", "not-found", "Content field was not found.");
			for (const entry of before.entries.filter((entry) => entry.modelId === modelId)) assertContentEntryMatchesModel(entry, model, "remove-field");
			const now = this.clock("remove-field");
			return {
				models: before.models.map((candidate) => candidate.id === modelId ? {
					...model,
					updatedAt: now < model.updatedAt ? model.updatedAt : now,
					document: {
						...model.document,
						fields: model.document.fields.filter((field) => field.id !== fieldId)
					}
				} : candidate),
				entries: before.entries.map((entry) => entry.modelId === modelId && Object.hasOwn(entry.values, fieldId) ? {
					...entry,
					updatedAt: now < entry.updatedAt ? entry.updatedAt : now,
					values: withoutField(entry.values, fieldId)
				} : entry),
				value: void 0
			};
		});
	}
	async seed(seed) {
		if (!isPlainObject(seed) || !Array.isArray(seed.models) || !Array.isArray(seed.entries)) throw contentError("seed", "validation", "A Content seed requires model and Entry arrays.");
		const models = /* @__PURE__ */ new Map();
		for (const model of seed.models) {
			const validation = validateContentModelRecord(model);
			if (!validation.ok) throw contentError("seed", "validation", validation.issue.message);
			assertStorableId$2("seed", "model", model.id);
			this.assertLocalSchema(model, "seed");
			if (models.has(model.id)) throw contentError("seed", "validation", `Duplicate seed model id "${model.id}".`);
			models.set(model.id, validation.value);
		}
		const entryIds = /* @__PURE__ */ new Set();
		const singleCounts = /* @__PURE__ */ new Map();
		for (const entry of seed.entries) {
			const validation = validateContentEntryRecord(entry);
			if (!validation.ok) throw contentError("seed", "validation", validation.issue.message);
			assertStorableId$2("seed", "Entry", entry.id);
			if (entryIds.has(entry.id)) throw contentError("seed", "validation", `Duplicate seed Entry id "${entry.id}".`);
			entryIds.add(entry.id);
			const model = models.get(entry.modelId);
			if (!model) throw contentError("seed", "validation", `Seed Entry references missing model "${entry.modelId}".`);
			assertContentEntryMatchesModel(validation.value, model, "seed");
			if (model.document.kind === "single") {
				const count = (singleCounts.get(model.id) ?? 0) + 1;
				singleCounts.set(model.id, count);
				if (count > 1) throw contentError("seed", "single-cardinality", "A Single seed permits at most one Entry.");
			}
		}
		const planned = structuredClone(seed);
		await this.mutate("seed", (before) => {
			const nextModels = [...before.models];
			for (const model of planned.models) if (!nextModels.some((candidate) => candidate.id === model.id)) nextModels.push(model);
			const nextEntries = [...before.entries];
			for (const entry of planned.entries) {
				const existing = nextEntries.find((candidate) => candidate.id === entry.id);
				if (existing) {
					if (existing.modelId !== entry.modelId) throw contentError("seed", "validation", `Seed Entry id "${entry.id}" conflicts with stored data.`);
					continue;
				}
				const model = nextModels.find((candidate) => candidate.id === entry.modelId);
				if (!model) throw contentError("seed", "validation", `Seed Entry references missing model "${entry.modelId}".`);
				assertContentEntryMatchesModel(entry, model, "seed");
				if (model.document.kind === "single" && nextEntries.some((candidate) => candidate.modelId === entry.modelId)) throw contentError("seed", "single-cardinality", "A Single model permits at most one Entry.");
				nextEntries.push(entry);
			}
			return {
				models: nextModels,
				entries: nextEntries,
				value: void 0
			};
		});
	}
	async clear() {
		if ((await this.scanForInitialization()).failures.length) throw contentError("clear", "validation", "Content storage contains invalid data and was preserved. Use startFresh to discard it explicitly.");
		await this.forceClear();
	}
	/** Discards records the scan refused to read, so it never validates them. */
	async forceClear() {
		await this.mutate("clear", (before, decoded) => {
			if (!before.models.length && !before.entries.length && !decoded.revisions.length && !decoded.receipts.size) throw new UnchangedContent(before, void 0);
			return {
				models: [],
				entries: [],
				discardHistory: true,
				value: void 0
			};
		}, { validateBefore: false });
	}
	async transact(mutation) {
		this.assertMutationShape(mutation);
		const planned = structuredClone(mutation);
		const { snapshot } = await this.mutate("transact", (before) => {
			let models = [...before.models];
			let entries = [...before.entries];
			for (const operation of planned.operations) switch (operation.kind) {
				case "put-model": {
					const old = models.find((model) => model.id === operation.record.id);
					if (old && (old.createdAt !== operation.record.createdAt || old.document.kind !== operation.record.document.kind)) throw contentError("transact", "immutable-kind", "Model creation identity and cardinality are immutable.");
					if (old && old.document.fields.some((field) => !operation.record.document.fields.some((next) => next.id === field.id))) throw contentError("transact", "field-removal-required", "Use remove-field to remove stored fields.");
					if (old) for (const field of old.document.fields) {
						const next = operation.record.document.fields.find((candidate) => candidate.id === field.id);
						if (next && next.kind !== field.kind && entries.some((entry) => entry.modelId === old.id && Object.hasOwn(entry.values, field.id))) throw contentError("transact", "field-in-use", "Stored field kinds cannot change while entries use them.");
					}
					models = [...models.filter((model) => model.id !== operation.record.id), operation.record];
					break;
				}
				case "put-entry": {
					const old = entries.find((entry) => entry.id === operation.record.id);
					entries = [...entries.filter((entry) => entry.id !== operation.record.id), {
						...operation.record,
						lifecycle: old?.lifecycle ?? operation.record.lifecycle
					}];
					break;
				}
				case "unpublish-entry":
				case "publish-entry": {
					if (!entries.find((entry) => entry.id === operation.id)) throw contentError("transact", "not-found", "Content Entry was not found.");
					const lifecycle = operation.kind === "publish-entry" ? "published" : "draft";
					entries = entries.map((entry) => entry.id === operation.id ? {
						...entry,
						lifecycle
					} : entry);
					break;
				}
				case "delete-entry":
					entries = entries.filter((entry) => entry.id !== operation.id);
					break;
				case "delete-model":
					models = models.filter((model) => model.id !== operation.id);
					entries = entries.filter((entry) => entry.modelId !== operation.id);
					break;
				case "remove-field": {
					const model = models.find((candidate) => candidate.id === operation.modelId);
					if (!model) throw contentError("transact", "not-found", "Content model was not found.");
					if (!model.document.fields.some((field) => field.id === operation.fieldId)) throw contentError("transact", "not-found", "Field does not exist.");
					const now = this.clock("transact");
					models = models.map((candidate) => candidate.id === operation.modelId ? {
						...model,
						updatedAt: now < model.updatedAt ? model.updatedAt : now,
						document: {
							...model.document,
							fields: model.document.fields.filter((field) => field.id !== operation.fieldId)
						}
					} : candidate);
					entries = entries.map((entry) => entry.modelId === operation.modelId && Object.hasOwn(entry.values, operation.fieldId) ? {
						...entry,
						updatedAt: now < entry.updatedAt ? entry.updatedAt : now,
						values: withoutField(entry.values, operation.fieldId)
					} : entry);
					break;
				}
			}
			return {
				models,
				entries,
				value: void 0,
				publishes: new Set(planned.operations.flatMap((step) => step.kind === "publish-entry" ? [step.id] : []))
			};
		}, { expectedMutationToken: planned.expectedMutationToken });
		return snapshot;
	}
	/**
	* Validate the whole mutation envelope before any state is read, so a
	* malformed batch is rejected without ever reaching the record store — the
	* filesystem analogue of "rejects malformed operations before writes".
	*/
	assertMutationShape(mutation) {
		if (!isPlainObject(mutation) || Object.keys(mutation).sort().join(",") !== "expectedMutationToken,operations" || !Number.isSafeInteger(mutation.expectedMutationToken) || mutation.expectedMutationToken < 0 || !Array.isArray(mutation.operations)) throw contentError("transact", "validation", "Mutation requires a durable expected token and operations.");
		for (const operation of mutation.operations) {
			if (!isPlainObject(operation)) throw contentError("transact", "validation", "Mutation operation must be an object.");
			const keys = operation.kind === "put-model" || operation.kind === "put-entry" ? ["kind", "record"] : operation.kind === "remove-field" ? [
				"kind",
				"modelId",
				"fieldId"
			] : ["kind", "id"];
			if (typeof operation.kind !== "string" || ![
				"put-model",
				"put-entry",
				"delete-model",
				"delete-entry",
				"remove-field",
				"unpublish-entry",
				"publish-entry"
			].includes(operation.kind) || Object.keys(operation).sort().join(",") !== keys.slice().sort().join(",")) throw contentError("transact", "validation", "Unknown or malformed mutation operation.");
			if (operation.kind === "put-entry" && !validateContentEntryRecord(operation.record).ok) throw contentError("transact", "validation", "Invalid entry mutation.");
			if ("id" in operation && !isSafeRecordId(operation.id) || operation.kind === "remove-field" && (!isSafeRecordId(operation.modelId) || !isSafeRecordId(operation.fieldId))) throw contentError("transact", "validation", "Mutation identities must be safe record ids.");
		}
		for (const operation of mutation.operations) {
			if (operation.kind !== "put-model") continue;
			const valid = validateContentModelRecord(operation.record);
			if (!valid.ok) throw contentError("transact", "validation", valid.issue.message);
			assertStorableId$2("transact", "model", operation.record.id);
			this.assertLocalSchema(operation.record, "transact");
		}
	}
	/** The activation fence last applied by publication reconciliation. */
	async activationFence() {
		return (await this.read("read-all")).decoded.activationGeneration;
	}
	/** One Entry's revisions, newest first, below `beforeSequence` when given. */
	async listRevisions(entryId, page) {
		const { decoded } = await this.read("list-revisions");
		return decoded.revisions.filter((revision) => revision.entry.recordId === entryId && (page.beforeSequence === void 0 || revision.sequence < page.beforeSequence)).reverse().slice(0, page.limit).map((revision) => structuredClone(revision));
	}
	/** Entries of one model that were removed, each as its newest revision: the values it was removed with. */
	async listRemovedEntries(modelId) {
		const { decoded } = await this.read("list-revisions");
		const present = new Set(decoded.entries.map((entry) => entry.id));
		const removed = /* @__PURE__ */ new Map();
		for (const revision of decoded.revisions) {
			if (revision.entry.modelId !== modelId || present.has(revision.entry.recordId)) continue;
			const latest = removed.get(revision.entry.recordId);
			if (!latest || revision.sequence > latest.sequence) removed.set(revision.entry.recordId, revision);
		}
		return [...removed.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.entry.recordId.localeCompare(b.entry.recordId)).map((revision) => structuredClone(revision));
	}
	async readRevision(revisionId) {
		const { decoded } = await this.read("read-revision");
		const revision = decoded.revisions.find((candidate) => candidate.id === revisionId);
		return revision ? structuredClone(revision) : null;
	}
	async readReceipt(actorId, operationKey) {
		const { decoded } = await this.read("edit-entry");
		const receipt = decoded.receipts.get(await receiptRecordId(actorId, operationKey));
		return receipt ? structuredClone(receipt) : null;
	}
	/**
	* One keyed edit of one Entry's values: the Entry change, its revision and
	* its receipt commit together or not at all. A repeated key with the same
	* request returns the stored receipt before any precondition is checked, so a
	* retry after a lost acknowledgement never appends a second revision.
	*/
	async editEntry(edit) {
		if (!edit.operation || typeof edit.operation.key !== "string" || !edit.operation.key.trim() || edit.operation.key.length > 200) throw contentError("edit-entry", "validation", "An edit requires an operation key of at most 200 characters.");
		if (!Number.isSafeInteger(edit.expectedMutationToken) || edit.expectedMutationToken < 0 || typeof edit.fingerprint !== "string" || !edit.fingerprint) throw contentError("edit-entry", "validation", "An edit requires an expected token and a request fingerprint.");
		if (edit.entry.providerId !== this.provider.id) throw contentError("edit-entry", "unsupported-transaction", "Cannot edit another provider.");
		const actorId = edit.provenance.actor?.id ?? null;
		const receiptId = await receiptRecordId(actorId, edit.operation.key);
		const { snapshot, value, receipt: written } = await this.mutate("edit-entry", (before, decoded) => {
			const stored = decoded.receipts.get(receiptId);
			if (stored) {
				if (stored.fingerprint !== edit.fingerprint) throw contentError("edit-entry", "operation-key-reuse", "This operation key was already used for a different request.");
				throw new UnchangedContent(before, {
					receipt: stored,
					replayed: true
				});
			}
			if (edit.expectedMutationToken > before.mutationToken) throw contentError("edit-entry", "conflict", "Content changed since the edit was prepared.");
			const current = before.entries.find((entry) => entry.id === edit.entry.recordId && entry.modelId === edit.entry.modelId);
			if (!current) throw contentError("edit-entry", "not-found", "Content Entry was not found.");
			if (current.generation > edit.expectedMutationToken) throw contentError("edit-entry", "conflict", "This Entry changed since the edit was prepared.");
			const model = this.model(before, current.modelId, "edit-entry");
			const values = edit.values(structuredClone(current), structuredClone(model));
			const receipt = {
				actorId,
				operationKey: edit.operation.key,
				fingerprint: edit.fingerprint,
				entry: structuredClone(edit.entry)
			};
			if (sameJson(values, current.values)) throw new UnchangedContent(before, {
				receipt: {
					...receipt,
					revisionId: latestRevision(decoded.revisions, current.id)?.id ?? null,
					mutationToken: before.mutationToken
				},
				replayed: false
			});
			const now = this.clock("edit-entry");
			const next = {
				...current,
				values,
				updatedAt: now < current.updatedAt ? current.updatedAt : now
			};
			assertContentEntryMatchesModel(next, model, "edit-entry");
			return {
				models: before.models,
				entries: [...before.entries.filter((entry) => entry.id !== current.id), next],
				revision: {
					provenance: edit.provenance,
					operation: edit.operation,
					...edit.restoredFrom ? { restoredFrom: edit.restoredFrom } : {}
				},
				receipt: {
					recordId: receiptId,
					value: receipt
				},
				value: {
					receipt: null,
					replayed: false
				}
			};
		});
		const receipt = value.receipt ?? written;
		if (!receipt) throw contentError("edit-entry", "transaction-failed", "The edit produced no receipt.");
		return {
			receipt: structuredClone(receipt),
			replayed: value.replayed,
			snapshot
		};
	}
	/**
	* Apply an activation's publication decisions behind a monotonic fence.
	*
	* The fence is stored with the records it guards, so a late callback from an
	* older activation — including one carrying no reconciliations at all — is
	* write-free rather than merely idempotent, and can never overwrite a newer
	* reconciled lifecycle.
	*/
	async reconcilePublication(reconciliations, activationGeneration, signal) {
		if (!Number.isSafeInteger(activationGeneration) || activationGeneration < 1) throw contentError("reconcile-publication", "validation", "A positive activation fence is required.");
		const seen = /* @__PURE__ */ new Set();
		for (const item of reconciliations) {
			if (!item.ref || item.ref.providerId !== this.provider.id) throw contentError("reconcile-publication", "unsupported-transaction", "Cannot reconcile another provider.");
			if (!isSafeRecordId(item.ref.recordId) || !isSafeRecordId(item.ref.modelId) || !Number.isSafeInteger(item.expectedGeneration) || item.expectedGeneration < 0 || typeof item.expectedDigest !== "string" || !["draft", "published"].includes(item.lifecycle) || seen.has(item.ref.recordId)) throw contentError("reconcile-publication", "validation", "Publication reconciliation must use unique valid identities and expected generations/digests.");
			seen.add(item.ref.recordId);
		}
		const planned = structuredClone(reconciliations);
		const { snapshot, value } = await this.mutate("reconcile-publication", (before, decoded) => {
			if (decoded.activationGeneration >= activationGeneration) throw new UnchangedContent(before, decoded.activationGeneration);
			const entries = before.entries.map((entry) => {
				const item = planned.find((candidate) => candidate.ref.recordId === entry.id);
				if (!item || entry.modelId !== item.ref.modelId) return entry;
				if (entry.generation !== item.expectedGeneration || contentEntryDigest(entry) !== item.expectedDigest) return entry;
				return {
					...entry,
					lifecycle: item.lifecycle
				};
			});
			return {
				models: before.models,
				entries,
				activationGeneration,
				value: activationGeneration
			};
		}, signal === void 0 ? {} : { signal });
		return {
			...snapshot,
			activationGeneration: value
		};
	}
	async initialize() {
		try {
			const scan = await this.scanForInitialization();
			if (scan.failures.length) return {
				status: "recovery-required",
				models: scan.models,
				recovery: recovery$2(scan.failures)
			};
			return {
				status: "ready",
				models: await this.listModels()
			};
		} catch (error) {
			return {
				status: "error",
				error: asContentError("initialize", "Content storage initialization failed.", error)
			};
		}
	}
	async startFresh() {
		try {
			await this.forceClear();
			return {
				status: "ready",
				models: await this.listModels()
			};
		} catch (error) {
			return {
				status: "error",
				error: asContentError("clear", "Starting fresh Content storage failed.", error)
			};
		}
	}
	clock(operation) {
		const now = this.now();
		if (!isCanonicalContentTimestamp(now)) throw contentError(operation, "validation", "The provider clock must return a canonical ISO timestamp.");
		return now;
	}
};
function sameJson(left, right) {
	return canonicalJson(left) === canonicalJson(right);
}
function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
	return JSON.stringify(value);
}
function latestRevision(revisions, entryId) {
	let latest;
	for (const revision of revisions) if (revision.entry.recordId === entryId && (!latest || revision.sequence > latest.sequence)) latest = revision;
	return latest;
}
async function receiptRecordId(actorId, operationKey) {
	const bytes = new TextEncoder().encode(JSON.stringify([actorId, operationKey]));
	return `${CONTENT_RECEIPT_RECORD_PREFIX}${[...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
function isRef(value) {
	return isPlainObject(value) && typeof value.providerId === "string" && isSafeRecordId(value.modelId) && isSafeRecordId(value.recordId);
}
function isRevision(value) {
	return isPlainObject(value) && typeof value.id === "string" && isSafeRecordId(value.id) && isRef(value.entry) && Number.isSafeInteger(value.sequence) && value.sequence >= 1 && (value.parentId === null || typeof value.parentId === "string") && isPlainObject(value.values) && typeof value.createdAt === "string" && typeof value.source === "string" && (value.actor === null || isPlainObject(value.actor) && typeof value.actor.id === "string") && isPlainObject(value.operation) && typeof value.operation.kind === "string";
}
function isReceipt(value) {
	return isPlainObject(value) && typeof value.operationKey === "string" && typeof value.fingerprint === "string" && (value.actorId === null || typeof value.actorId === "string") && isRef(value.entry) && (value.revisionId === null || typeof value.revisionId === "string") && Number.isSafeInteger(value.mutationToken);
}
function withoutField(values, fieldId) {
	const next = { ...values };
	delete next[fieldId];
	return next;
}
function asContentError(operation, message, error) {
	return error instanceof ContentPersistenceError ? error : contentError(operation, "unknown", message, error);
}
function recovery$2(failures) {
	const future = failures.find((failure) => failure.status === "future-schema");
	return {
		kind: "quarantined",
		reason: future ? "future-schema" : "invalid",
		sourcePreserved: true,
		affectedRecordIds: failures.map((failure) => failure.id),
		...future?.version === void 0 ? {} : { foundSchemaVersion: future.version },
		message: future ? "Content storage contains records from a newer schema. The source data was preserved." : "Content storage contains malformed records. The source data was preserved."
	};
}
// src/hosted-authoring/content-records.ts
function memoryRecords(records = []) {
	let snapshot = {
		schemaVersion: 1,
		generation: 0,
		mutationToken: "0".repeat(64),
		records: structuredClone(records)
	};
	return {
		root: "hosted-authoring-conversion",
		current: () => structuredClone(snapshot),
		async snapshot() {
			return structuredClone(snapshot);
		},
		async mutationToken() {
			return snapshot.mutationToken;
		},
		async commit(plan) {
			const next = await plan(structuredClone(snapshot));
			const generation = snapshot.generation + 1;
			snapshot = {
				schemaVersion: 1,
				generation,
				mutationToken: generation.toString(16).padStart(64, "0"),
				records: structuredClone(next.records)
			};
			return structuredClone(next.result);
		}
	};
}
/** The Content domain records of a new workspace holding exactly these models and Entries (lifecycles kept). */
async function contentRecordsFromSeed(seed) {
	const records = memoryRecords();
	await (await TransactionalContentStore.fromRecords(records, () => (/* @__PURE__ */ new Date()).toISOString(), {
		actor: null,
		source: "hosted-authoring-seed"
	})).seed({
		models: seed.models,
		entries: seed.entries
	});
	return [...records.current().records];
}
/** The provider id the app's Content store gives its own models and Entries. */
var WORKSPACE_CONTENT_PROVIDER_ID = CONTENT_PROVIDERS.filesystem.id;
function renameProvider$1(value, from, to) {
	if (Array.isArray(value)) return value.map((item) => renameProvider$1(item, from, to));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "providerId" && item === from ? to : renameProvider$1(item, from, to)]));
}
/** The Content domain records of a new workspace seeded from one hosted provider, e.g. the store's published baseline. */
async function contentRecordsFromHostedProvider(provider) {
	return contentRecordsFromSeed(renameProvider$1({
		models: provider.models,
		entries: provider.entries
	}, provider.providerId, WORKSPACE_CONTENT_PROVIDER_ID));
}
/** The workspace's current models and Entries as one hosted provider, ready for `planComposerPublish`. */
async function hostedProviderFromContentRecords(records, providerId) {
	const snapshot = await (await TransactionalContentStore.fromRecords(memoryRecords(records))).readAll();
	const { models, entries } = renameProvider$1({
		models: snapshot.models,
		entries: snapshot.entries
	}, WORKSPACE_CONTENT_PROVIDER_ID, providerId);
	return {
		providerId,
		models: structuredClone(models),
		entries: structuredClone(entries)
	};
}
// src/hosted-authoring/store.ts
var AUTHORING_SCHEMA_VERSION = 1;
/** One record's stored size limit, kept under D1's 2 MB row and bound-value limit with room for the other columns. */
var AUTHORING_MAX_RECORD_BYTES = 19e5;
var ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;
var DOMAIN_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
var TABLES = [
	["authoring_head", "CREATE TABLE authoring_head (domain TEXT PRIMARY KEY, generation INTEGER NOT NULL CHECK (generation >= 0), token TEXT NOT NULL)"],
	["authoring_record", "CREATE TABLE authoring_record (domain TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL CHECK (json_valid(json)), digest TEXT NOT NULL, PRIMARY KEY (domain, id))"],
	["authoring_guard", "CREATE TABLE authoring_guard (ok INTEGER NOT NULL)"]
];
var AUTHORING_TABLE_DEFINITIONS = Object.freeze(Object.fromEntries(TABLES));
var D1_INTERNAL_PREFIX = "_cf_";
var REFUSAL = /NOT NULL constraint failed: authoring_guard\.ok\b/;
/**
* `conflict`: a precondition refused the batch, so nothing was written; re-read and retry.
* `incompatible`: the database holds tables this store does not own; nothing was created or changed.
* `invalid`: the request was refused before anything was sent. `failed`: D1 failed; the write may or may not have committed.
*/
var HostedAuthoringError = class extends Error {
	code;
	constructor(code, message, options) {
		super(message, options);
		this.code = code;
		this.name = "HostedAuthoringError";
	}
};
var encoder = new TextEncoder();
var randomToken$1 = () => [...crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
async function recordDigest(json) {
	return [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(json)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
var invalid = (message) => {
	throw new HostedAuthoringError("invalid", message);
};
function assertAuthoringRecord(record) {
	if (!record || typeof record.id !== "string" || !ID_PATTERN.test(record.id)) invalid("A record needs a safe id of at most 256 characters.");
	if (typeof record.json !== "string" || encoder.encode(record.json).length > 19e5) invalid(`Record ${String(record?.id)} is missing or larger than ${AUTHORING_MAX_RECORD_BYTES} bytes.`);
	try {
		JSON.parse(record.json);
	} catch {
		invalid(`Record ${record.id} is not valid JSON.`);
	}
}
function createD1HostedAuthoringStore(db, options) {
	const domains = Object.freeze([...options.domains]);
	if (!domains.length || new Set(domains).size !== domains.length || domains.some((domain) => !DOMAIN_PATTERN.test(domain))) invalid("Name each authoring domain once, in lower-case letters, digits and dashes.");
	const known = (domain) => {
		if (!domains.includes(domain)) throw new HostedAuthoringError("not-found", `Unknown authoring domain ${JSON.stringify(domain)}.`);
	};
	const prepare = (sql, ...values) => values.length ? db.prepare(sql).bind(...values) : db.prepare(sql);
	async function batch(statements) {
		try {
			await db.batch(statements);
		} catch (error) {
			const message = [error, error?.cause].map((item) => item?.message).filter((item) => typeof item === "string").join(" ");
			if (REFUSAL.test(message)) throw new HostedAuthoringError("conflict", "The workspace changed; nothing was written. Re-read and retry.", { cause: error });
			throw new HostedAuthoringError("failed", "D1 did not confirm the write; it may or may not have committed. Re-read before retrying.", { cause: error });
		}
	}
	async function classify() {
		const own = ((await prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all()).results ?? []).filter((object) => !String(object.tbl_name).startsWith(D1_INTERNAL_PREFIX));
		if (!own.length) return "empty";
		const expected = new Map(TABLES);
		const foreign = own.filter((object) => !(object.type === "table" && expected.get(String(object.name)) === object.sql) && !(object.type === "index" && expected.has(String(object.tbl_name)) && object.sql === null));
		if (foreign.length || own.filter((object) => object.type === "table").length !== TABLES.length) throw new HostedAuthoringError("incompatible", `This database is not a hosted authoring workspace (${foreign.map((object) => object.name).join(", ") || "tables missing"}); nothing was created or changed. Give the authoring workspace its own D1 database.`);
		return "current";
	}
	async function readHead(domain) {
		const row = await prepare("SELECT generation, token FROM authoring_head WHERE domain = ?", domain).first();
		if (!row) throw new HostedAuthoringError("not-found", `The authoring workspace has no ${domain} domain; initialize it first.`);
		return {
			generation: Number(row.generation),
			mutationToken: String(row.token)
		};
	}
	async function verifyExisting() {
		if (await classify() !== "current") throw new HostedAuthoringError("incompatible", "Initialize the workspace through the editor first.");
		await verifyHeads();
	}
	async function verifyHeads() {
		const heads = (await prepare("SELECT domain FROM authoring_head").all()).results ?? [];
		const missing = domains.filter((domain) => !heads.some((row) => row.domain === domain));
		if (missing.length === domains.length) throw new HostedAuthoringError("incompatible", "The authoring tables exist but hold no workspace; nothing was changed.");
		if (missing.length) throw new HostedAuthoringError("incompatible", `The authoring workspace has no ${missing.join(", ")} domain; it is never reseeded. Recover it from its own records.`);
	}
	async function commit(domain, change, receipt, recheck) {
		known(domain);
		if (typeof change?.expectedMutationToken !== "string" || !Array.isArray(change.upserts) || !Array.isArray(change.deletes)) invalid("A commit needs the expected token, upserts and deletes.");
		const ids = [...change.upserts.map((record) => record.id), ...change.deletes];
		if (new Set(ids).size !== ids.length) invalid("A commit names a record twice.");
		for (const record of change.upserts) assertAuthoringRecord(record);
		for (const id of change.deletes) if (typeof id !== "string" || !ID_PATTERN.test(id)) invalid("A deleted record needs a safe id.");
		const current = await readHead(domain);
		if (current.mutationToken !== change.expectedMutationToken) throw new HostedAuthoringError("conflict", "The workspace changed; nothing was written. Re-read and retry.");
		const token = randomToken$1();
		const statements = [prepare("UPDATE authoring_head SET generation = generation + 1, token = ? WHERE domain = ? AND token = ?", token, domain, change.expectedMutationToken), prepare("INSERT INTO authoring_guard (ok) SELECT NULL WHERE changes() <> 1")];
		for (const record of change.upserts) statements.push(prepare("INSERT INTO authoring_record (domain, id, json, digest) VALUES (?, ?, ?, ?) ON CONFLICT (domain, id) DO UPDATE SET json = excluded.json, digest = excluded.digest", domain, record.id, record.json, await recordDigest(record.json)));
		for (const id of change.deletes) statements.push(prepare("DELETE FROM authoring_record WHERE domain = ? AND id = ?", domain, id));
		if (receipt) statements.push(prepare("INSERT INTO authoring_record(domain,id,json,digest) VALUES('_mcp',?,?,?)", receipt.id, JSON.stringify(receipt), receipt.digest));
		await recheck?.();
		await batch(statements);
		return {
			generation: current.generation + 1,
			mutationToken: token
		};
	}
	return {
		domains,
		async initialize(seed) {
			if (await classify() === "current") {
				await verifyHeads();
				return "existing";
			}
			const records = await seed();
			const statements = TABLES.map(([, sql]) => prepare(sql));
			for (const domain of domains) {
				const list = records[domain] ?? [];
				if (new Set(list.map((record) => record.id)).size !== list.length) invalid(`The ${domain} seed names a record twice.`);
				statements.push(prepare("INSERT INTO authoring_head (domain, generation, token) VALUES (?, 0, ?)", domain, randomToken$1()));
				for (const record of list) {
					assertAuthoringRecord(record);
					statements.push(prepare("INSERT INTO authoring_record (domain, id, json, digest) VALUES (?, ?, ?, ?)", domain, record.id, record.json, await recordDigest(record.json)));
				}
			}
			for (const domain of Object.keys(records)) known(domain);
			try {
				await batch(statements);
			} catch (error) {
				if (await classify() === "current") return "existing";
				throw error;
			}
			return "created";
		},
		async head(domain) {
			known(domain);
			return readHead(domain);
		},
		async snapshot(domain) {
			known(domain);
			const [head, rows] = await db.batch([prepare("SELECT generation, token FROM authoring_head WHERE domain = ?", domain), prepare("SELECT id, json FROM authoring_record WHERE domain = ? ORDER BY id", domain)]);
			const row = head?.results?.[0];
			if (!row) throw new HostedAuthoringError("not-found", `The authoring workspace has no ${domain} domain; initialize it first.`);
			return {
				schemaVersion: 1,
				generation: Number(row.generation),
				mutationToken: String(row.token),
				records: (rows?.results ?? []).map((item) => ({
					id: String(item.id),
					json: String(item.json)
				}))
			};
		},
		async record(domain, id) {
			known(domain);
			const row = await prepare("SELECT json FROM authoring_record WHERE domain = ? AND id = ?", domain, id).first();
			return row ? {
				id,
				json: String(row.json)
			} : void 0;
		},
		verifyExisting,
		commit: (domain, change) => commit(domain, change),
		commitReviewed: (change, receipt, recheck) => commit("content", change, receipt, recheck),
		async reviewedDigest(id) {
			const row = await prepare("SELECT digest FROM authoring_record WHERE domain='_mcp' AND id=?", id).first();
			return row ? String(row.digest) : null;
		}
	};
}
// src/hosted-authoring/pages.ts
var LIMIT = 5e3;
var isName = (value) => typeof value === "string" && value.length > 0 && value.length <= 256;
/** Checks the request body of `POST <basePath>/pages`. */
function hostedPageRequest(value) {
	const invalid = (message) => {
		throw new HostedAuthoringError("invalid", message);
	};
	if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("A page request is a JSON object.");
	const { pathname, entries, without, ...rest } = value;
	if (Object.keys(rest).length) invalid(`A page request has no field ${Object.keys(rest)[0]}.`);
	if (typeof pathname !== "string" || !pathname.startsWith("/") || pathname.length > 8192) invalid("A page request names one site path starting with /.");
	if (!Array.isArray(entries) || entries.length > LIMIT || !Array.isArray(without) || without.length > LIMIT) return invalid("A page request lists its changed and left-out Entries.");
	for (const item of entries) if (!item || typeof item !== "object" || Object.keys(item).some((key) => key !== "providerId" && key !== "record") || !isName(item.providerId) || !validateContentEntryRecord(item.record).ok) invalid("A changed Entry is not valid.");
	for (const item of without) if (!item || typeof item !== "object" || Object.keys(item).some((key) => ![
		"providerId",
		"modelId",
		"recordId"
	].includes(key)) || !isName(item.providerId) || !isName(item.modelId) || !isName(item.recordId)) invalid("A left-out Entry is not valid.");
	return {
		pathname,
		entries,
		without
	};
}
function withEntries(project, saved, { entries, without }) {
	const content = project.providers.content.map((provider) => {
		const base = provider.id === WORKSPACE_CONTENT_PROVIDER_ID ? saved : provider.entries;
		const models = new Set(provider.models.map(({ id }) => id));
		const own = new Map(entries.filter(({ providerId }) => providerId === provider.id).map(({ record }) => [`${record.modelId}/${record.id}`, record]));
		for (const record of own.values()) if (!models.has(record.modelId)) throw new HostedAuthoringError("not-found", "An Entry names a Content type this project does not have.");
		const out = new Set(without.filter(({ providerId }) => providerId === provider.id).map(({ modelId, recordId }) => `${modelId}/${recordId}`));
		const kept = base.filter((entry) => !out.has(`${entry.modelId}/${entry.id}`)).map((entry) => {
			const key = `${entry.modelId}/${entry.id}`;
			const next = own.get(key) ?? entry;
			own.delete(key);
			return next;
		});
		return {
			...provider,
			entries: [...kept, ...own.values()]
		};
	});
	const known = new Set(project.providers.content.map(({ id }) => id));
	if (entries.some(({ providerId }) => !known.has(providerId))) throw new HostedAuthoringError("not-found", "An Entry names a Content provider this project does not have.");
	return {
		...project,
		providers: {
			...project.providers,
			content
		}
	};
}
async function revisionOf(records, changes) {
	const text = JSON.stringify([
		records.map(({ id, json }) => [id, json]),
		changes.entries,
		changes.without
	]);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
/**
* The `pages` option of `createHostedAuthoringServer`: compiles the project with the workspace's Content (and the
* unsaved changes) and draws the requested route with the host's renderer. A path the site has no page for is null.
* Uploaded files are not pinned: a page names them by their reference, which `serveAsset` answers.
*/
function createHostedSitePages(options) {
	const catalog = createComponentCatalog(options.manifest);
	return async ({ pathname, entries, without, read }) => {
		if (entries.length + without.length > 0 && !options.overlay) throw new HostedAuthoringError("unsupported-capability", "This renderer shows saved Entries only.");
		const records = await read("content");
		const saved = (await hostedProviderFromContentRecords(records, WORKSPACE_CONTENT_PROVIDER_ID)).entries;
		const project = withEntries(options.project, saved, {
			entries,
			without
		});
		const compiled = await compileSiteProject(project, {
			componentCatalog: catalog,
			policy: "authoring-preview",
			unfinishedEntries: true,
			pathname
		});
		const [route] = compiled.status === "ready" ? compiled.build.routes : compiled.routes;
		if (!route) return null;
		const { route: rendered, targets } = renderedRoute(structuredClone(route));
		const identity = {
			...options.identity,
			revision: await revisionOf(records, {
				entries,
				without
			}),
			pathname
		};
		const html = await options.renderer.renderDocument({
			purpose: "preview",
			assetPins: [],
			route: rendered,
			identity,
			targets,
			project: structuredClone(project)
		});
		if (typeof html !== "string" || !/<\/body\s*>/i.test(html)) throw new Error("The host renderer must return a complete HTML document with a body.");
		return html;
	};
}
// src/content/editorial/types.ts
var EditorialError = class extends Error {
	code;
	diagnostics;
	name = "EditorialError";
	constructor(code, message, diagnostics = []) {
		super(message);
		this.code = code;
		this.diagnostics = diagnostics;
	}
};
// src/content/editorial/differences.ts
function canonicalEditorialJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalEditorialJson).join(",")}]`;
	if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalEditorialJson(value[key])}`).join(",")}}`;
	return JSON.stringify(value);
}
function sameEditorialValue(left, right) {
	return left === void 0 || right === void 0 ? left === right : canonicalEditorialJson(left) === canonicalEditorialJson(right);
}
/** Field-level differences in definition order, then fields the current definition no longer has. */
function editorialDifferences(fields, before, after) {
	const known = new Set(fields.map((field) => field.id));
	const removed = [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(after)])].filter((fieldId) => !known.has(fieldId)).sort();
	return [...fields.map((field) => ({
		fieldId: field.id,
		key: field.key,
		label: field.label,
		removedFromDefinition: false
	})), ...removed.map((fieldId) => ({
		fieldId,
		key: fieldId,
		label: fieldId,
		removedFromDefinition: true
	}))].flatMap((field) => {
		const previous = before[field.fieldId], next = after[field.fieldId];
		if (sameEditorialValue(previous, next)) return [];
		return [{
			...field,
			change: previous === void 0 ? "added" : next === void 0 ? "removed" : "changed",
			...previous !== void 0 ? { before: previous } : {},
			...next !== void 0 ? { after: next } : {}
		}];
	});
}
// src/content/editorial/native.ts
var DEFAULT_LIMIT = 50;
var MAX_LIMIT = 100;
function createNativeContentEditorial(options) {
	const { store } = options;
	const provenance = {
		actor: options.provenance.actor ? { id: options.provenance.actor.id } : null,
		source: options.provenance.source
	};
	if (!provenance.source.trim()) throw new EditorialError("configuration-required", "A trusted source label is required.");
	async function read() {
		try {
			return await store.readAll();
		} catch (error) {
			throw translate(error);
		}
	}
	function own(entry) {
		if (entry.providerId !== store.provider.id) throw new EditorialError("not-found", "Entry is unavailable.");
	}
	function locate(snapshot, ref) {
		const entry = snapshot.entries.find((candidate) => candidate.id === ref.recordId && candidate.modelId === ref.modelId);
		const model = snapshot.models.find((candidate) => candidate.id === ref.modelId);
		return entry && model ? {
			entry,
			model
		} : null;
	}
	const publishedEntry = (published, ref) => published?.entries.find((entry) => entry.id === ref.recordId && entry.modelId === ref.modelId);
	async function head(ref) {
		return (await store.listRevisions(ref.recordId, { limit: 1 }))[0]?.id ?? null;
	}
	async function revisionFor(ref, revisionId) {
		const revision = await store.readRevision(revisionId);
		if (!revision || revision.entry.recordId !== ref.recordId || revision.entry.modelId !== ref.modelId) throw new EditorialError("not-found", "Revision is unavailable.");
		return revision;
	}
	function expectedToken(expected) {
		if (!/^(0|[1-9]\d{0,15})$/.test(expected)) throw new EditorialError("invalid-request", "Malformed precondition.");
		return Number(expected);
	}
	function assertCurrent(snapshot, expected) {
		if (expectedToken(expected) !== snapshot.mutationToken) throw new EditorialError("revision-conflict", "This entry was changed in the meantime. Try again.");
	}
	function candidate(entry, model, request) {
		const names = [...Object.keys(request.values), ...request.clear];
		if (new Set(names).size !== names.length) throw new EditorialError("invalid-request", "Fields may be named only once.");
		const values = structuredClone(entry.values);
		for (const fieldId of request.clear) delete values[fieldId];
		for (const [fieldId, value] of Object.entries(request.values)) values[fieldId] = structuredClone(value);
		const diagnostics = fieldDiagnostics(model, entry.values, values);
		if (diagnostics.length) throw new EditorialError("invalid-value", "Some values do not fit their fields. Nothing was saved.", diagnostics);
		return values;
	}
	async function fingerprint(request) {
		const bytes = new TextEncoder().encode(canonicalEditorialJson({
			provider: store.provider.id,
			actor: provenance.actor?.id ?? null,
			source: provenance.source,
			request
		}));
		return [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
	}
	function receipt(value) {
		return {
			operationKey: value.operationKey,
			entry: structuredClone(value.entry),
			revisionId: value.revisionId,
			expected: String(value.mutationToken)
		};
	}
	async function view(snapshot, published, ref, perspective) {
		own(ref);
		const working = locate(snapshot, ref);
		const release = publishedEntry(published, ref);
		if (!working && !(perspective === "published" && release)) throw new EditorialError("not-found", `Entry has no ${perspective} version.`);
		const shown = perspective === "working" ? working?.entry : release;
		if (!shown) throw new EditorialError("not-found", `Entry has no ${perspective} version.`);
		const workingRevisionId = await head(ref);
		return structuredClone({
			entry: {
				providerId: store.provider.id,
				modelId: ref.modelId,
				recordId: ref.recordId
			},
			perspective,
			status: !release ? "new" : working && !sameEditorialValue(working.entry.values, release.values) ? "changed" : "published",
			lifecycle: working?.entry.lifecycle ?? shown.lifecycle,
			updatedAt: shown.updatedAt,
			values: shown.values,
			workingRevisionId,
			valuesIdentity: perspective === "working" ? {
				perspective,
				token: String(snapshot.mutationToken),
				revisionId: workingRevisionId
			} : {
				perspective,
				release: published.release,
				fence: published.fence
			},
			expected: String(snapshot.mutationToken)
		});
	}
	async function targetValues(snapshot, ref, target) {
		if ("revisionId" in target) return (await revisionFor(ref, target.revisionId)).values;
		if (target.perspective === "working") return locate(snapshot, ref)?.entry.values ?? {};
		return publishedEntry(await options.readPublished(), ref)?.values ?? {};
	}
	async function edit(request, kind, body, values, restoredFrom) {
		own(request.entry);
		if (typeof request.operationKey !== "string" || !request.operationKey.trim()) throw new EditorialError("invalid-request", "An operation key is required.");
		try {
			return receipt((await store.editEntry({
				entry: request.entry,
				expectedMutationToken: expectedToken(request.expected),
				operation: {
					kind,
					key: request.operationKey
				},
				provenance,
				fingerprint: await fingerprint({
					kind,
					entry: request.entry,
					expected: request.expected,
					body
				}),
				...restoredFrom ? { restoredFrom } : {},
				values
			})).receipt);
		} catch (error) {
			throw translate(error);
		}
	}
	return {
		backend: "native",
		async readEntry(query) {
			const [snapshot, published] = [await read(), await options.readPublished()];
			return view(snapshot, published, query.entry, query.perspective);
		},
		async readFields(query) {
			own(query.entry);
			const model = (await read()).models.find((candidate) => candidate.id === query.entry.modelId);
			if (!model) throw new EditorialError("not-found", "Entry model is unavailable.");
			return model.document.fields.map((field) => ({
				id: field.id,
				key: field.key,
				label: field.label,
				kind: field.kind,
				required: field.required
			}));
		},
		async listRevisions(query) {
			own(query.entry);
			const limit = query.limit ?? DEFAULT_LIMIT;
			if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new EditorialError("invalid-request", `Page limit must be an integer from 1 to ${MAX_LIMIT}.`);
			if (query.cursor !== void 0 && !/^[1-9]\d{0,15}$/.test(query.cursor)) throw new EditorialError("invalid-request", "Malformed cursor.");
			const revisions = (await store.listRevisions(query.entry.recordId, {
				...query.cursor ? { beforeSequence: Number(query.cursor) } : {},
				limit: limit + 1
			})).filter((revision) => revision.entry.modelId === query.entry.modelId);
			const page = revisions.slice(0, limit);
			return {
				revisions: structuredClone(page),
				nextCursor: revisions.length > limit ? String(page.at(-1).sequence) : null
			};
		},
		async readRevision(query) {
			own(query.entry);
			return structuredClone(await revisionFor(query.entry, query.revisionId));
		},
		async compare(query) {
			own(query.entry);
			const snapshot = await read();
			const [before, after] = [await targetValues(snapshot, query.entry, query.from), await targetValues(snapshot, query.entry, query.to)];
			const fields = snapshot.models.find((model) => model.id === query.entry.modelId)?.document.fields ?? [];
			return structuredClone({
				entry: query.entry,
				from: query.from,
				to: query.to,
				differences: editorialDifferences(fields, before, after)
			});
		},
		async validateFields(request) {
			own(request.entry);
			const snapshot = await read();
			assertCurrent(snapshot, request.expected);
			const found = locate(snapshot, request.entry);
			if (!found) throw new EditorialError("not-found", "Entry is unavailable.");
			const values = candidate(found.entry, found.model, request);
			const issues = await store.validateEntryValues?.({
				...found.entry,
				values
			}, found.model, found.entry);
			if (issues?.length) throw refusedBySite(issues);
			return structuredClone({
				entry: request.entry,
				expected: request.expected,
				values,
				differences: editorialDifferences(found.model.document.fields, found.entry.values, values)
			});
		},
		async checkValues({ entry: ref, values }) {
			own(ref);
			if (!isPlainObject(values)) throw new EditorialError("invalid-request", "The values to check are missing.");
			const snapshot = await read();
			const model = snapshot.models.find((candidate) => candidate.id === ref.modelId);
			if (!model) throw new EditorialError("not-found", "Entry model is unavailable.");
			const saved = locate(snapshot, ref)?.entry ?? createContentEntryRecord(ref.modelId, {}, { id: ref.recordId });
			const misfits = fieldDiagnostics(model, saved.values, values), fitting = { ...values };
			for (const { fieldId } of misfits) if (Object.hasOwn(saved.values, fieldId)) fitting[fieldId] = saved.values[fieldId];
			else delete fitting[fieldId];
			const issues = await store.checkEntryValues?.({
				...saved,
				values: fitting
			}, model, saved) ?? null;
			return issues && [...misfits, ...siteDiagnostics(issues)];
		},
		async saveFields(request) {
			return edit(request, "set-fields", {
				values: request.values,
				clear: request.clear
			}, (entry, model) => candidate(entry, model, request));
		},
		async restoreRevision(request) {
			own(request.entry);
			const revision = await revisionFor(request.entry, request.revisionId);
			return edit(request, "restore-revision", { revisionId: request.revisionId }, (entry, model) => {
				const diagnostics = fieldDiagnostics(model, entry.values, revision.values);
				if (diagnostics.length) throw new EditorialError("restore-incompatible", "This version no longer fits the fields of its content type. Nothing was changed.", diagnostics);
				return structuredClone(revision.values);
			}, revision.id);
		},
		async readOperation(query) {
			own(query.entry);
			if (typeof query.operationKey !== "string" || !query.operationKey.trim()) throw new EditorialError("invalid-request", "An operation key is required.");
			let found;
			try {
				found = await store.readReceipt(provenance.actor?.id ?? null, query.operationKey);
			} catch (error) {
				throw translate(error);
			}
			if (!found) return null;
			if (found.entry.recordId !== query.entry.recordId || found.entry.modelId !== query.entry.modelId) throw new EditorialError("operation-key-reuse", "This operation key belongs to another Entry.");
			if (found.revisionId && (await store.readRevision(found.revisionId))?.source !== provenance.source) throw new EditorialError("operation-key-reuse", "This operation key belongs to another source.");
			return receipt(found);
		},
		async publicationStatus() {
			const published = await options.readPublished();
			return {
				activated: {
					release: published?.release ?? null,
					fence: published?.fence ?? 0
				},
				submission: await options.readSubmission?.() ?? null,
				artifact: null,
				deployed: false
			};
		}
	};
}
/** Every changed field the current definition refuses, so a refusal names each one. */
function fieldDiagnostics(model, before, after) {
	const diagnostics = [];
	for (const fieldId of [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
		const next = after[fieldId];
		if (sameEditorialValue(before[fieldId], next)) continue;
		const field = model.document.fields.find((candidate) => candidate.id === fieldId);
		if (!field) {
			if (next !== void 0) diagnostics.push({
				fieldId,
				code: "field-removed",
				message: "The current definition no longer has this field."
			});
			continue;
		}
		if (next !== void 0 && !isValueValidForField(field, next)) diagnostics.push({
			fieldId,
			code: "invalid-value",
			message: `The value for "${field.label}" does not match ${field.kind}.`
		});
	}
	return diagnostics;
}
var siteDiagnostics = (issues) => issues.map(({ fieldId, message }) => ({
	fieldId,
	code: "invalid-value",
	message
}));
var refusedBySite = (issues) => new EditorialError("invalid-value", "The site's rules refused this change. Nothing was saved.", siteDiagnostics(issues));
/** A store's refusal by the site's own rules, field by field; null for any other error. */
function siteRefusal(error) {
	return error instanceof ContentPersistenceError && error.issues.length ? refusedBySite(error.issues) : null;
}
function translate(error) {
	if (!(error instanceof ContentPersistenceError)) return error;
	if (error.issues.length) return refusedBySite(error.issues);
	return new EditorialError(error.code === "conflict" ? "revision-conflict" : error.code === "operation-key-reuse" ? "operation-key-reuse" : error.code === "not-found" ? "not-found" : error.code === "validation" || error.code === "field-in-use" || error.code === "reference-in-use" ? "invalid-value" : error.code === "unsupported-transaction" ? "forbidden" : "unavailable", error.message);
}
// src/content/editorial/ai.ts
/** Field keys and kinds Content-AI may write. Anything else is refused. */
var CONTENT_AI_FIELD_KEYS = ["title", "body"];
var CONTENT_AI_KINDS = /* @__PURE__ */ new Set([
	"text",
	"long-text",
	"markdown"
]);
var MAX_VALUE = 5e4;
var DAY_MS = 864e5;
async function contentAiCandidateDigest(value) {
	const bytes = new TextEncoder().encode(canonicalEditorialJson({
		entry: value.entry,
		expected: value.expected,
		candidate: value.candidate,
		...value.validationPolicy === void 0 ? {} : { validationPolicy: value.validationPolicy }
	}));
	return [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function contentAiScope(options, ai, entry) {
	const policy = options.contentFields?.find((item) => item.providerId === entry.providerId && item.modelId === entry.modelId);
	const fields = (await ai.readFields({ entry })).filter((field) => CONTENT_AI_KINDS.has(field.kind) && (options.contentFields === void 0 ? CONTENT_AI_FIELD_KEYS.includes(field.key) : policy?.fieldIds.includes(field.id)));
	if (!fields.length) throw new EditorialError("forbidden", "No editable text fields are permitted by this host's Content-AI policy.");
	return fields;
}
/** Internal trusted staging API. Never dispatched by the Content browser wire. No inference call. */
function createContentAiStager(options) {
	return {
		stage: (request, guard = {}) => stageValidatedContentAi(options, request, options.providerLabel, guard),
		/** Lookup only: recover the immutable proposal before checking current source state. */
		async recover(raw, guard = {}) {
			const request = structuredClone(raw);
			guard.signal?.throwIfAborted();
			if (request.preparationKey === void 0) throw new EditorialError("invalid-request", "Recovery requires a proposal preparation key.");
			return readPreparedProposal(options, await preparationIdentity(options, request, options.providerLabel), guard);
		}
	};
}
async function sha256(value) {
	const bytes = new TextEncoder().encode(canonicalEditorialJson(value));
	return [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function preparationIdentity(options, request, provider) {
	if (typeof request.summary !== "string" || request.summary.length > 1e3 || !request.values || typeof request.values !== "object" || Array.isArray(request.values) || Object.keys(request.values).length > 100) throw new EditorialError("invalid-request", "Malformed bounded Content proposal.");
	if (request.preparationKey !== void 0 && (typeof request.preparationKey !== "string" || !request.preparationKey.trim() || request.preparationKey.length > 512)) throw new EditorialError("invalid-request", "Malformed proposal preparation key.");
	return {
		keyDigest: request.preparationKey === void 0 ? void 0 : await sha256({
			owner: options.owner,
			actorId: options.actor?.id ?? null,
			key: request.preparationKey
		}),
		payloadDigest: await sha256({
			entry: request.entry,
			expected: request.expected,
			values: request.values,
			summary: request.summary,
			provider
		})
	};
}
async function readPreparedProposal(options, identity, guard) {
	const { keyDigest, payloadDigest } = identity;
	guard.signal?.throwIfAborted();
	if (!keyDigest) return null;
	const id = `stage-${keyDigest}`;
	const record = await options.store.read(id);
	if (!record) return null;
	if (record.owner !== options.owner || record.actorId !== (options.actor?.id ?? null) || record.proposal.id !== id || record.preparation?.keyDigest !== keyDigest || record.preparation.payloadDigest !== payloadDigest) throw new EditorialError("operation-key-reuse", "This preparation key belongs to another proposal.");
	guard.signal?.throwIfAborted();
	await guard.beforePersist?.();
	guard.signal?.throwIfAborted();
	return {
		status: "proposed",
		proposal: structuredClone(record.proposal)
	};
}
async function stageValidatedContentAi(options, raw, provider, guard) {
	const request = structuredClone(raw);
	guard.signal?.throwIfAborted();
	const identity = await preparationIdentity(options, request, provider);
	const { keyDigest, payloadDigest } = identity;
	const id = keyDigest ? `stage-${keyDigest}` : options.createId();
	const replay = () => readPreparedProposal(options, identity, guard);
	const prior = await replay();
	if (prior) return prior;
	const ai = options.boundary({
		actor: options.actor,
		source: "content-ai"
	});
	const fields = await contentAiScope(options, ai, request.entry);
	for (const [id, value] of Object.entries(request.values)) {
		const field = fields.find((field) => field.id === id);
		if (!field) throw new EditorialError("forbidden", `Content-AI may not write "${id}".`);
		if (typeof value !== "string" || value.length > MAX_VALUE) throw new EditorialError("invalid-value", `The proposed ${field.label} is not usable text.`);
	}
	if (!Object.keys(request.values).length) return {
		status: "refused",
		message: "The model proposed no change."
	};
	const validationPolicy = await options.validationIdentity?.();
	const validation = await ai.validateFields({
		entry: request.entry,
		expected: request.expected,
		values: request.values,
		clear: []
	});
	if (!validation.differences.length) return {
		status: "refused",
		message: "The proposal matches the saved values; there is nothing to apply."
	};
	const createdAt = options.now?.() ?? /* @__PURE__ */ new Date();
	const proposal = {
		id,
		entry: request.entry,
		expected: request.expected,
		summary: request.summary,
		values: request.values,
		differences: validation.differences,
		candidate: validation.values,
		...validationPolicy === void 0 ? {} : { validationPolicy },
		candidateDigest: await contentAiCandidateDigest({
			entry: request.entry,
			expected: request.expected,
			candidate: validation.values,
			validationPolicy
		}),
		operationKey: `content-ai:${id}`,
		provider,
		createdAt: createdAt.toISOString(),
		expiresAt: new Date(createdAt.getTime() + (options.ttlMs ?? DAY_MS)).toISOString()
	};
	guard.signal?.throwIfAborted();
	await guard.beforePersist?.();
	if (await options.validationIdentity?.() !== validationPolicy) throw new EditorialError("revision-conflict", "Content validation policy changed during proposal review.");
	guard.signal?.throwIfAborted();
	try {
		await options.store.create({
			schemaVersion: 1,
			owner: options.owner,
			actorId: options.actor?.id ?? null,
			proposal,
			...keyDigest ? { preparation: {
				keyDigest,
				payloadDigest
			} } : {}
		});
	} catch (error) {
		const recovered = await replay();
		if (recovered) return recovered;
		throw error;
	}
	guard.signal?.throwIfAborted();
	return {
		status: "proposed",
		proposal: structuredClone(proposal)
	};
}
// src/mapping/storage/filesystem/types.ts
/** Reserved record id for the domain metadata document; no Mapping id may use it. */
var MAPPING_META_RECORD_ID = "meta";
/**
* The provider's exact-physical-shape check.
*
* A directory of JSON documents cannot be interrogated for its keys and
* uniqueness, so the layout it was written with is recorded once, in the domain
* metadata document, and compared on every open. A store whose marker differs is refused
* with `unsupported-version`: the records are preserved exactly as found and
* nothing is re-shaped to fit the current expectation.
*/
var MAPPING_FILESYSTEM_LAYOUT = Object.freeze({
	layoutVersion: 1,
	mappingRecordSchemaVersion: 2
});
// src/mapping/storage/filesystem/transactional-store.ts
function mappingError(operation, code, message, cause) {
	return new MappingPersistenceError(operation, code, message, code === "read-failed" || code === "write-failed" || code === "conflict" || code === "transaction-failed", cause === void 0 ? void 0 : { cause });
}
/**
* Thrown by a plan that decided nothing should be written. Throwing is what
* guarantees it: the record store writes nothing at all when a plan throws, so
* a no-op mutation cannot advance the mutation token.
*/
var UnchangedMapping = class {
	value;
	constructor(value) {
		this.value = value;
	}
};
function envelope$1(id, value) {
	return {
		id,
		json: `${JSON.stringify(value, null, 2)}\n`
	};
}
function sameLayout$1(value) {
	return JSON.stringify(value) === JSON.stringify(MAPPING_FILESYSTEM_LAYOUT);
}
function compareById$1(a, b) {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function rawId$1(raw, fallback) {
	return raw !== null && typeof raw === "object" && "id" in raw && typeof raw.id === "string" ? raw.id : fallback;
}
function assertStorableId$1(operation, id) {
	if (id === "meta") throw mappingError(operation, "validation", `Mapping id "${id}" is reserved for storage metadata.`);
}
function field$2(payload, key) {
	return payload === null || typeof payload !== "object" ? void 0 : payload[key];
}
var TransactionalMappingStore = class {
	records;
	provider = MAPPING_PROVIDERS.filesystem;
	constructor(records) {
		this.records = records;
	}
	static async fromRecords(records) {
		const store = new this(records);
		await store.open();
		return store;
	}
	get root() {
		return this.records.root;
	}
	/**
	* Stamp the layout marker on a brand-new store, and refuse an existing one
	* whose marker does not match. Refusing at open is the point: a mismatched
	* store is never partially read, and never quietly re-shaped.
	*/
	async open() {
		const snapshot = await this.records.snapshot();
		if (snapshot.records.length > 0) {
			this.decode(snapshot, "initialize");
			return;
		}
		try {
			await this.records.commit((before) => {
				if (before.records.length > 0) throw new UnchangedMapping(null);
				return {
					records: [envelope$1(MAPPING_META_RECORD_ID, { layout: MAPPING_FILESYSTEM_LAYOUT })],
					result: null
				};
			});
		} catch (cause) {
			if (!(cause instanceof UnchangedMapping)) throw cause;
		}
	}
	decode(snapshot, operation) {
		const metaJson = snapshot.records.find((record) => record.id === MAPPING_META_RECORD_ID)?.json;
		if (metaJson === void 0) throw mappingError(operation, "unsupported-version", "Mapping storage has no layout marker. Records are preserved; explicit recovery is required.");
		const meta = this.parse(operation, MAPPING_META_RECORD_ID, metaJson);
		if (!isPlainObject(meta) || Object.keys(meta).join(",") !== "layout" || !sameLayout$1(meta.layout)) throw mappingError(operation, "unsupported-version", "Mapping storage layout marker is missing or unsupported. Records are preserved; explicit recovery is required.");
		const records = [];
		for (const record of snapshot.records) {
			if (record.id === "meta") continue;
			const raw = this.parse(operation, record.id, record.json);
			records.push({
				id: record.id,
				raw,
				loaded: decodeMappingRecord(raw)
			});
		}
		return { records: records.sort(compareById$1) };
	}
	parse(operation, id, json) {
		try {
			return JSON.parse(json);
		} catch (cause) {
			throw mappingError(operation, "blocked", `Mapping record "${id}" is not valid JSON. It was preserved; explicit recovery is required.`, cause);
		}
	}
	/** Every record must load; a snapshot is all-or-nothing. */
	strict(decoded, operation) {
		return decoded.records.map((record) => {
			if (record.loaded.status !== "loaded") throw mappingError(operation, "validation", "Invalid Mapping data was preserved. Use explicit recovery.");
			return record.loaded.record;
		});
	}
	envelopes(records, operation) {
		return [envelope$1(MAPPING_META_RECORD_ID, { layout: MAPPING_FILESYSTEM_LAYOUT }), ...[...records].sort(compareById$1).map((record) => {
			assertStorableId$1(operation, record.id);
			return envelope$1(record.id, record);
		})];
	}
	async runCommit(operation, run) {
		try {
			return await run();
		} catch (cause) {
			if (cause instanceof UnchangedMapping) return cause.value;
			if (cause instanceof MappingPersistenceError) throw cause;
			throw mappingError(operation, "transaction-failed", `The Mapping ${operation} transaction did not complete.`, cause);
		}
	}
	/**
	* Run one whole mutation.
	*
	* `plan` sees the complete validated before-state and returns the complete
	* after-state.
	*/
	mutate(operation, plan, options = {}) {
		return this.runCommit(operation, () => this.records.commit(async (context) => {
			const planned = await plan(this.strict(this.decode(context, operation), operation));
			return {
				records: this.envelopes(planned.records, operation),
				result: planned.value
			};
		}, { expectedMutationToken: options.expectedMutationToken }));
	}
	/**
	* Reads the current generation and no record. `snapshot()` still checks the
	* layout marker and every record before a token is used for a save.
	*/
	mutationToken() {
		return this.records.mutationToken();
	}
	async snapshot() {
		const context = await this.records.snapshot();
		return {
			mutationToken: context.mutationToken,
			records: this.strict(this.decode(context, "list"), "list")
		};
	}
	async readAll() {
		return (await this.snapshot()).records;
	}
	async list() {
		const scan = await this.scanForInitialization("list");
		if (scan.failures.length) throw mappingError("list", "validation", "Mapping storage contains records that cannot be listed safely.");
		return scan.summaries;
	}
	async get(id) {
		if (!isSafeRecordId(id)) return {
			status: "not-found",
			id
		};
		const record = this.decode(await this.records.snapshot(), "get").records.find((candidate) => candidate.id === id);
		return record === void 0 ? {
			status: "not-found",
			id
		} : record.loaded;
	}
	async scanForInitialization(operation = "initialize") {
		const decoded = this.decode(await this.records.snapshot(), operation);
		const summaries = [];
		const failures = [];
		decoded.records.forEach((record, index) => {
			if (record.loaded.status === "loaded") summaries.push(summarizeMapping(record.loaded.record));
			else if (record.loaded.status !== "not-found") failures.push({
				id: rawId$1(record.raw, `unknown-${index + 1}`),
				status: record.loaded.status,
				...record.loaded.status === "future-schema" ? { version: record.loaded.foundSchemaVersion } : {}
			});
		});
		return {
			summaries: summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
			failures
		};
	}
	async put(record) {
		const validation = validateMappingRecord(record);
		if (!validation.ok) throw mappingError("put", "validation", validation.issue.message);
		const next = structuredClone(validation.record);
		assertStorableId$1("put", next.id);
		await this.mutate("put", (before) => {
			const existing = before.find((candidate) => candidate.id === next.id);
			if (existing && existing.createdAt !== next.createdAt) throw mappingError("put", "validation", "Mapping createdAt is immutable after persistence.");
			return {
				records: [...before.filter((candidate) => candidate.id !== next.id), next],
				value: void 0
			};
		});
	}
	async delete(id) {
		if (!isSafeRecordId(id)) return false;
		return this.mutate("delete", (before) => {
			if (!before.some((candidate) => candidate.id === id)) throw new UnchangedMapping(false);
			return {
				records: before.filter((candidate) => candidate.id !== id),
				value: true
			};
		});
	}
	async seed(seed) {
		if (!isPlainObject(seed) || !Array.isArray(seed.mappings)) throw mappingError("seed", "validation", "A Mapping seed requires a mappings array.");
		const validated = [];
		const ids = /* @__PURE__ */ new Set();
		for (const record of seed.mappings) {
			const validation = validateMappingRecord(record);
			if (!validation.ok) throw mappingError("seed", "validation", validation.issue.message);
			if (ids.has(validation.record.id)) throw mappingError("seed", "validation", `Duplicate seed Mapping id "${validation.record.id}".`);
			ids.add(validation.record.id);
			assertStorableId$1("seed", validation.record.id);
			validated.push(structuredClone(validation.record));
		}
		await this.mutate("seed", (before) => {
			const records = [...before];
			for (const record of validated) if (!records.some((candidate) => candidate.id === record.id)) records.push(record);
			return {
				records,
				value: void 0
			};
		});
	}
	async clear() {
		await this.mutate("clear", (before) => {
			if (!before.length) throw new UnchangedMapping(void 0);
			return {
				records: [],
				value: void 0
			};
		});
	}
	/** Discards records the scan refused to read, so it never validates them. */
	async forceClear() {
		await this.runCommit("clear", () => this.records.commit((context) => {
			if (!this.decode(context, "clear").records.length) throw new UnchangedMapping(void 0);
			return {
				records: [envelope$1(MAPPING_META_RECORD_ID, { layout: MAPPING_FILESYSTEM_LAYOUT })],
				result: void 0
			};
		}));
	}
	/**
	* Apply a whole batch of steps as one commit, protected by the record
	* store's own opaque mutation token. Mapping has no atomic batch of its own,
	* so this is what the shared `{expectedMutationToken, steps}` wire envelope
	* drives instead of a bespoke `transact` operation.
	*/
	async applyTransaction(request) {
		await this.mutate("transact", (before) => {
			let current = before;
			for (const step of request.steps) current = this.applyStep(current, step);
			return {
				records: current,
				value: current
			};
		}, { expectedMutationToken: request.expectedMutationToken });
		return this.snapshot();
	}
	applyStep(records, step) {
		switch (step.operation) {
			case "put": {
				const validation = validateMappingRecord(field$2(step.payload, "record"));
				if (!validation.ok) throw mappingError("transact", "validation", validation.issue.message);
				const next = structuredClone(validation.record);
				assertStorableId$1("transact", next.id);
				const existing = records.find((candidate) => candidate.id === next.id);
				if (existing && existing.createdAt !== next.createdAt) throw mappingError("transact", "validation", "Mapping createdAt is immutable after persistence.");
				return [...records.filter((candidate) => candidate.id !== next.id), next];
			}
			case "delete": {
				const id = field$2(step.payload, "id");
				if (typeof id !== "string") throw mappingError("transact", "validation", "A delete step requires a Mapping id.");
				return records.filter((candidate) => candidate.id !== id);
			}
			case "clear": return [];
			default: throw mappingError("transact", "validation", `Unsupported Mapping transaction step "${step.operation}".`);
		}
	}
	async initialize() {
		try {
			const scan = await this.scanForInitialization("initialize");
			if (scan.failures.length) return {
				status: "recovery-required",
				summaries: scan.summaries,
				recovery: recovery$1(scan.failures)
			};
			return {
				status: "ready",
				summaries: await this.list()
			};
		} catch (error) {
			return {
				status: "error",
				error: asMappingError("initialize", "Mapping storage initialization failed.", error)
			};
		}
	}
	async startFresh() {
		try {
			await this.forceClear();
			return {
				status: "ready",
				summaries: await this.list()
			};
		} catch (error) {
			return {
				status: "error",
				error: asMappingError("clear", "Starting fresh Mapping storage failed.", error)
			};
		}
	}
};
function asMappingError(operation, message, error) {
	return error instanceof MappingPersistenceError ? error : mappingError(operation, "unknown", message, error);
}
function recovery$1(failures) {
	const future = failures.find((failure) => failure.status === "future-schema");
	return {
		kind: "quarantined",
		reason: future ? "future-schema" : "invalid",
		sourcePreserved: true,
		affectedRecordIds: failures.map((failure) => failure.id),
		...future?.version === void 0 ? {} : { foundSchemaVersion: future.version },
		message: future ? "Mapping storage contains records from a newer schema. The source data was preserved." : "Mapping storage contains malformed records. The source data was preserved."
	};
}
// src/sitemapper/library/types.ts
/** Operational provider failure. Decode and record validation use outcomes. */
var SitemapPersistenceError = class extends Error {
	operation;
	code;
	retryable;
	name = "SitemapPersistenceError";
	constructor(operation, code, message, retryable, options) {
		super(message, options);
		this.operation = operation;
		this.code = code;
		this.retryable = retryable;
	}
	/**
	* Structured context the shared file-provider transport forwards verbatim.
	* `retryable` is not derivable from the code alone, so it has to cross the
	* wire rather than be re-guessed browser-side.
	*/
	get details() {
		return { retryable: this.retryable };
	}
};
var SITEMAP_PROVIDERS = { filesystem: {
	id: "sitemap-filesystem",
	label: "Project files"
} };
// src/sitemapper/library/helpers.ts
function countPages(nodes) {
	let count = 0;
	for (const node of nodes) count += 1 + countPages(node.children);
	return count;
}
function countSitemapPages(record) {
	return countPages(record.document.root);
}
function countUnassigned(nodes) {
	let count = 0;
	for (const node of nodes) {
		if (node.source.kind === "unassigned") count += 1;
		count += countUnassigned(node.children);
	}
	return count;
}
/** Pages still waiting for a Composition or a Mapping route family. */
function countUnassignedSitemapPages(record) {
	return countUnassigned(record.document.root);
}
/** The single provider-neutral summary builder. */
function summarizeSitemap(record) {
	return {
		id: record.id,
		name: record.document.name,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		pageCount: countSitemapPages(record),
		unassignedCount: countUnassignedSitemapPages(record)
	};
}
/** Newest updated record first; equal timestamps use ascending id order. */
function compareSitemapSummariesNewestFirst(a, b) {
	if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
	if (a.id === b.id) return 0;
	return a.id < b.id ? -1 : 1;
}
// src/sitemapper/library/validate.ts
var RECORD_KEYS = [
	"id",
	"createdAt",
	"updatedAt",
	"document"
];
function isValidSitemapTimestamp(value) {
	if (typeof value !== "string") return false;
	const parsed = new Date(value);
	return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}
function issue(code, message, foundSchemaVersion) {
	return {
		ok: false,
		issue: {
			code,
			message,
			...foundSchemaVersion === void 0 ? {} : { foundSchemaVersion }
		}
	};
}
/** Strict validation for values crossing a persistence boundary. */
function validateSitemapRecord(value) {
	if (!isPlainObject(value)) return issue("invalid-record", "Sitemap record must be a plain object.");
	if (Object.keys(value).length !== RECORD_KEYS.length || !RECORD_KEYS.every((key) => Object.hasOwn(value, key))) return issue("invalid-record-keys", "Sitemap record must contain exactly its canonical envelope fields.");
	if (!isJsonSafe(value)) return issue("not-json-safe", "Sitemap record contains data that is not JSON-safe.");
	if (!isSafeRecordId(value.id)) return issue("unsafe-id", "Sitemap record id is not a path-safe id.");
	if (!isValidSitemapTimestamp(value.createdAt)) return issue("invalid-created-at", "Sitemap record createdAt must be a canonical ISO timestamp.");
	if (!isValidSitemapTimestamp(value.updatedAt)) return issue("invalid-updated-at", "Sitemap record updatedAt must be a canonical ISO timestamp.");
	if (value.updatedAt < value.createdAt) return issue("invalid-timestamp-order", "Sitemap record updatedAt cannot precede createdAt.");
	const decoded = decodeSitemapDocument(value.document);
	if (decoded.status === "future-schema") return issue("future-schema", `Sitemap document schema ${decoded.foundSchemaVersion} is newer than the supported schema.`, decoded.foundSchemaVersion);
	if (decoded.status === "malformed") return issue("malformed-document", "Sitemap document is malformed or uses an unsupported schema.");
	const document = isStructurallyValidDocument(decoded.document);
	if (!document.ok) return issue("malformed-document", `Sitemap document is malformed at ${document.path}.`);
	if (document.document.id !== value.id) return issue("record-document-id-mismatch", "Sitemap record id must match its document id.");
	return {
		ok: true,
		record: {
			...value,
			document: document.document
		}
	};
}
/** Classify unknown provider data without mutating or discarding it. */
function loadSitemapRecord(value) {
	const validation = validateSitemapRecord(value);
	if (validation.ok) return {
		status: "loaded",
		record: validation.record
	};
	if (validation.issue.code === "future-schema") return {
		status: "future-schema",
		foundSchemaVersion: validation.issue.foundSchemaVersion,
		raw: value
	};
	return {
		status: "invalid",
		issue: validation.issue,
		raw: value
	};
}
// src/sitemapper/storage/filesystem/types.ts
/** Reserved record id for the domain metadata document; no Sitemap id may use it. */
var SITEMAP_META_RECORD_ID = "meta";
/**
* The provider's exact-physical-shape check.
*
* A directory of JSON documents cannot be interrogated for its keys and
* uniqueness, so the layout it was written with is recorded once, in the domain
* metadata document, and compared on every open. A store whose marker differs is refused
* with `unsupported-version`: the records are preserved exactly as found and
* nothing is re-shaped to fit the current expectation.
*/
var SITEMAP_FILESYSTEM_LAYOUT = Object.freeze({
	layoutVersion: 1,
	sitemapRecordSchemaVersion: 3
});
// src/sitemapper/storage/filesystem/transactional-store.ts
function sitemapError(operation, code, message, cause) {
	return new SitemapPersistenceError(operation, code, message, code === "read-failed" || code === "write-failed" || code === "conflict" || code === "transaction-failed", cause === void 0 ? void 0 : { cause });
}
/**
* Thrown by a plan that decided nothing should be written. Throwing is what
* guarantees it: the record store writes nothing at all when a plan throws, so
* a no-op mutation cannot advance the mutation token.
*/
var UnchangedSitemap = class {
	value;
	constructor(value) {
		this.value = value;
	}
};
function envelope(id, value) {
	return {
		id,
		json: `${JSON.stringify(value, null, 2)}\n`
	};
}
function sameLayout(value) {
	return JSON.stringify(value) === JSON.stringify(SITEMAP_FILESYSTEM_LAYOUT);
}
function compareById(a, b) {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function rawId(raw, fallback) {
	return raw !== null && typeof raw === "object" && "id" in raw && typeof raw.id === "string" ? raw.id : fallback;
}
function assertStorableId(operation, id) {
	if (id === "meta") throw sitemapError(operation, "validation", `Sitemap id "${id}" is reserved for storage metadata.`);
}
function field$1(payload, key) {
	return payload === null || typeof payload !== "object" ? void 0 : payload[key];
}
var TransactionalSitemapStore = class {
	records;
	provider = SITEMAP_PROVIDERS.filesystem;
	constructor(records) {
		this.records = records;
	}
	static async fromRecords(records) {
		const store = new this(records);
		await store.open();
		return store;
	}
	get root() {
		return this.records.root;
	}
	/**
	* Stamp the layout marker on a brand-new store, and refuse an existing one
	* whose marker does not match. Refusing at open is the point: a mismatched
	* store is never partially read, and never quietly re-shaped.
	*/
	async open() {
		const snapshot = await this.records.snapshot();
		if (snapshot.records.length > 0) {
			this.decode(snapshot, "initialize");
			return;
		}
		try {
			await this.records.commit((before) => {
				if (before.records.length > 0) throw new UnchangedSitemap(null);
				return {
					records: [envelope(SITEMAP_META_RECORD_ID, { layout: SITEMAP_FILESYSTEM_LAYOUT })],
					result: null
				};
			});
		} catch (cause) {
			if (!(cause instanceof UnchangedSitemap)) throw cause;
		}
	}
	/** Re-checks the layout marker on every call — never only at open. */
	decode(snapshot, operation) {
		const metaJson = snapshot.records.find((record) => record.id === SITEMAP_META_RECORD_ID)?.json;
		if (metaJson === void 0) throw sitemapError(operation, "unsupported-version", "Sitemap storage has no layout marker. Records are preserved; explicit recovery is required.");
		const meta = this.parse(operation, SITEMAP_META_RECORD_ID, metaJson);
		if (!isPlainObject(meta) || Object.keys(meta).join(",") !== "layout" || !sameLayout(meta.layout)) throw sitemapError(operation, "unsupported-version", "Sitemap storage layout marker is missing or unsupported. Records are preserved; explicit recovery is required.");
		const records = [];
		for (const record of snapshot.records) {
			if (record.id === "meta") continue;
			const raw = this.parse(operation, record.id, record.json);
			records.push({
				id: record.id,
				raw,
				loaded: loadSitemapRecord(raw)
			});
		}
		return { records: records.sort(compareById) };
	}
	parse(operation, id, json) {
		try {
			return JSON.parse(json);
		} catch (cause) {
			throw sitemapError(operation, "blocked", `Sitemap record "${id}" is not valid JSON. It was preserved; explicit recovery is required.`, cause);
		}
	}
	/** Every record must load; a snapshot is all-or-nothing. */
	strict(decoded, operation) {
		return decoded.records.map((record) => {
			if (record.loaded.status !== "loaded") throw sitemapError(operation, "validation", "Invalid Sitemap data was preserved. Use explicit recovery.");
			return record.loaded.record;
		});
	}
	envelopes(records, operation) {
		return [envelope(SITEMAP_META_RECORD_ID, { layout: SITEMAP_FILESYSTEM_LAYOUT }), ...[...records].sort(compareById).map((record) => {
			assertStorableId(operation, record.id);
			return envelope(record.id, record);
		})];
	}
	async runCommit(operation, run) {
		try {
			return await run();
		} catch (cause) {
			if (cause instanceof UnchangedSitemap) return cause.value;
			if (cause instanceof SitemapPersistenceError) throw cause;
			throw sitemapError(operation, "transaction-failed", `The Sitemap ${operation} transaction did not complete.`, cause);
		}
	}
	/**
	* Run one whole mutation. `plan` sees the complete validated before-state and
	* returns the complete after-state.
	*/
	mutate(operation, plan, options = {}) {
		return this.runCommit(operation, () => this.records.commit(async (context) => {
			const planned = await plan(this.strict(this.decode(context, operation), operation));
			return {
				records: this.envelopes(planned.records, operation),
				result: planned.value
			};
		}, { expectedMutationToken: options.expectedMutationToken }));
	}
	/**
	* Reads the current generation and no record. `snapshot()` still checks the
	* layout marker and every record before a token is used for a save.
	*/
	mutationToken() {
		return this.records.mutationToken();
	}
	async snapshot() {
		const context = await this.records.snapshot();
		return {
			mutationToken: context.mutationToken,
			records: this.strict(this.decode(context, "list"), "list")
		};
	}
	async readAll() {
		return (await this.snapshot()).records;
	}
	async list() {
		const scan = await this.scanForInitialization("list");
		if (scan.failures.length) throw sitemapError("list", "validation", "Sitemapper storage contains records that cannot be listed safely.");
		return scan.summaries;
	}
	async get(id) {
		if (!isSafeRecordId(id)) return {
			status: "not-found",
			id
		};
		const record = this.decode(await this.records.snapshot(), "get").records.find((candidate) => candidate.id === id);
		return record === void 0 ? {
			status: "not-found",
			id
		} : record.loaded;
	}
	async scanForInitialization(operation = "initialize") {
		const decoded = this.decode(await this.records.snapshot(), operation);
		const summaries = [];
		const failures = [];
		decoded.records.forEach((record, index) => {
			if (record.loaded.status === "loaded") summaries.push(summarizeSitemap(record.loaded.record));
			else if (record.loaded.status !== "not-found") failures.push({
				id: rawId(record.raw, `unknown-${index + 1}`),
				status: record.loaded.status,
				...record.loaded.status === "future-schema" ? { version: record.loaded.foundSchemaVersion } : {}
			});
		});
		return {
			summaries: summaries.sort(compareSitemapSummariesNewestFirst),
			failures
		};
	}
	async put(record) {
		const validation = validateSitemapRecord(record);
		if (!validation.ok) throw sitemapError("put", "validation", validation.issue.message);
		const next = structuredClone(validation.record);
		assertStorableId("put", next.id);
		await this.mutate("put", (before) => ({
			records: [...before.filter((candidate) => candidate.id !== next.id), next],
			value: void 0
		}));
	}
	async delete(id) {
		if (!isSafeRecordId(id)) return false;
		return this.mutate("delete", (before) => {
			if (!before.some((candidate) => candidate.id === id)) throw new UnchangedSitemap(false);
			return {
				records: before.filter((candidate) => candidate.id !== id),
				value: true
			};
		});
	}
	async seed(records) {
		const validated = [];
		const ids = /* @__PURE__ */ new Set();
		for (const record of records) {
			const validation = validateSitemapRecord(record);
			if (!validation.ok) throw sitemapError("put", "validation", validation.issue.message);
			if (ids.has(validation.record.id)) throw sitemapError("put", "validation", `Duplicate seed Sitemap id "${validation.record.id}".`);
			ids.add(validation.record.id);
			assertStorableId("put", validation.record.id);
			validated.push(structuredClone(validation.record));
		}
		await this.mutate("put", (before) => {
			const next = [...before];
			for (const record of validated) if (!next.some((candidate) => candidate.id === record.id)) next.push(record);
			return {
				records: next,
				value: void 0
			};
		});
	}
	async clear() {
		await this.mutate("clear", (before) => {
			if (!before.length) throw new UnchangedSitemap(void 0);
			return {
				records: [],
				value: void 0
			};
		});
	}
	/** Discards records the scan refused to read, so it never validates them. */
	async forceClear() {
		await this.runCommit("clear", () => this.records.commit((context) => {
			if (!this.decode(context, "clear").records.length) throw new UnchangedSitemap(void 0);
			return {
				records: [envelope(SITEMAP_META_RECORD_ID, { layout: SITEMAP_FILESYSTEM_LAYOUT })],
				result: void 0
			};
		}));
	}
	/**
	* Apply a whole batch of steps as one commit, protected by the record
	* store's own opaque mutation token. Sitemapper has no atomic batch of its
	* own, so this is what the shared `{expectedMutationToken, steps}` wire
	* envelope drives instead of a bespoke `transact` operation.
	*/
	async applyTransaction(request) {
		await this.mutate("transact", (before) => {
			let current = before;
			for (const step of request.steps) current = this.applyStep(current, step);
			return {
				records: current,
				value: current
			};
		}, { expectedMutationToken: request.expectedMutationToken });
		return this.snapshot();
	}
	applyStep(records, step) {
		switch (step.operation) {
			case "put": {
				const validation = validateSitemapRecord(field$1(step.payload, "record"));
				if (!validation.ok) throw sitemapError("transact", "validation", validation.issue.message);
				const next = structuredClone(validation.record);
				assertStorableId("transact", next.id);
				return [...records.filter((candidate) => candidate.id !== next.id), next];
			}
			case "delete": {
				const id = field$1(step.payload, "id");
				if (typeof id !== "string") throw sitemapError("transact", "validation", "A delete step requires a Sitemap id.");
				return records.filter((candidate) => candidate.id !== id);
			}
			case "clear": return [];
			default: throw sitemapError("transact", "validation", `Unsupported Sitemap transaction step "${step.operation}".`);
		}
	}
	async initialize() {
		try {
			const scan = await this.scanForInitialization("initialize");
			if (scan.failures.length) return {
				status: "recovery-required",
				summaries: scan.summaries,
				recovery: recovery(scan.failures)
			};
			return {
				status: "ready",
				summaries: await this.list()
			};
		} catch (error) {
			return {
				status: "error",
				error: asSitemapError("initialize", "Sitemap storage initialization failed.", error)
			};
		}
	}
	async startFresh() {
		try {
			await this.forceClear();
			return {
				status: "ready",
				summaries: await this.list()
			};
		} catch (error) {
			return {
				status: "error",
				error: asSitemapError("clear", "Starting fresh Sitemap storage failed.", error)
			};
		}
	}
};
function asSitemapError(operation, message, error) {
	return error instanceof SitemapPersistenceError ? error : sitemapError(operation, "unknown", message, error);
}
function recovery(failures) {
	const future = failures.find((failure) => failure.status === "future-schema");
	return {
		kind: "quarantined",
		reason: future ? "future-schema" : "invalid",
		sourcePreserved: true,
		affectedRecordIds: failures.map((failure) => failure.id),
		...future?.version === void 0 ? {} : { foundSchemaVersion: future.version },
		message: future ? "Sitemap storage contains records from a newer schema. The source data was preserved." : "Sitemap storage contains malformed records. The source data was preserved."
	};
}
// src/site-project/source-entries.ts
function sameRef(value, entry) {
	if (!value || typeof value !== "object") return false;
	const ref = value;
	return ref.providerId === entry.providerId && ref.modelId === entry.modelId && ref.recordId === entry.recordId;
}
function mentions(value, entry) {
	if (Array.isArray(value)) return value.some((item) => mentions(item, entry));
	if (!value || typeof value !== "object") return false;
	return sameRef(value, entry) || Object.values(value).some((item) => mentions(item, entry));
}
/** A single-mode Mapping renders its model's one Entry without naming it. */
function showsSoleEntry(document, entry) {
	const mapping = document;
	return mapping?.mode?.kind === "single" && mapping.contentModel?.providerId === entry.providerId && mapping.contentModel.recordId === entry.modelId;
}
function recordLabel(record) {
	const name = record.document?.name;
	return typeof name === "string" && name ? name : record.id;
}
/**
* Every saved record in the project that names this Entry by its exact
* provider/model/record identity, the shape shared by Content references,
* Mapping pins and Sitemap selections, plus single-mode Mappings of its
* model. The Entry's own record is skipped.
*/
function sourceEntryUses(project, entry) {
	const uses = [];
	const add = (domain, recordId, label) => uses.push({
		domain,
		recordId,
		label
	});
	for (const provider of project.providers.compositions) for (const record of provider.records) if (mentions(record, entry)) add("compositions", record.id, `Page design "${recordLabel(record)}"`);
	for (const provider of project.providers.mappings) for (const record of provider.records) if (mentions(record, entry) || showsSoleEntry(record.document, entry)) add("mappings", record.id, `Content rule "${recordLabel(record)}"`);
	for (const provider of project.providers.sitemaps) for (const record of provider.records) if (mentions(record, entry)) add("sitemaps", record.id, `Sitemap "${recordLabel(record)}"`);
	for (const provider of project.providers.content) {
		for (const model of provider.models) if (mentions(model, entry)) add("content", model.id, `Content type "${recordLabel(model)}"`);
		for (const record of provider.entries) {
			if (provider.id === entry.providerId && record.modelId === entry.modelId && record.id === entry.recordId) continue;
			if (!mentions(record.values, entry)) continue;
			uses.push({
				domain: "content",
				recordId: record.id,
				entry: {
					providerId: provider.id,
					modelId: record.modelId,
					recordId: record.id
				},
				label: `Entry "${record.id}" in ${recordLabel(provider.models.find((model) => model.id === record.modelId) ?? { id: record.modelId })}`
			});
		}
	}
	project.collectionAttachments.forEach((attachment, index) => {
		if (mentions(attachment, entry)) add("collectionAttachments", String(index), `Attached list ${index + 1}`);
	});
	return uses;
}
function checkedEntryRef(input) {
	const { providerId, modelId, recordId } = input?.entry ?? {};
	if (![
		providerId,
		modelId,
		recordId
	].every((value) => typeof value === "string" && value)) throw new EditorialError("invalid-request", "Choose a saved entry.");
	return {
		providerId,
		modelId,
		recordId
	};
}
function entryInState(project, input, state, wrongState) {
	const entry = checkedEntryRef(input);
	if (!Number.isSafeInteger(input.expectedGeneration)) throw new EditorialError("invalid-request", "Choose a saved entry.");
	const record = project.providers.content.find((row) => row.id === entry.providerId)?.entries.find((row) => row.modelId === entry.modelId && row.id === entry.recordId);
	if (!record) throw new EditorialError("not-found", "This entry was already removed.");
	if (record.generation !== input.expectedGeneration) throw new EditorialError("revision-conflict", "This entry was changed in the meantime. Try again.");
	if (record.lifecycle !== state) throw new EditorialError("invalid-request", wrongState);
	return record;
}
function unusedEntry(project, input, state, wrongState) {
	const record = entryInState(project, input, state, wrongState);
	const uses = sourceEntryUses(project, checkedEntryRef(input));
	if (uses.length) throw new EditorialError("forbidden", `Still used by ${uses.map((use) => use.label).join(", ")}. Remove those references in the site source first.`);
	return record;
}
/** The published Entry, once nothing names it: a release never ships a dangling reference. */
function unpublishableEntry(project, input) {
	return unusedEntry(project, input, "published", "This entry is already unpublished.");
}
/** The Entry that was taken offline, on its way back to the site. */
function republishableEntry(project, input) {
	return entryInState(project, input, "draft", "This entry is already published.");
}
/** The unpublished, unused Entry. Its newest revision keeps the values for restore. */
function trashableEntry(project, input) {
	return unusedEntry(project, input, "draft", "Unpublish the entry before moving it to trash.");
}
/** The trashed Entry as a draft again, with the values it was trashed with. */
function restoredEntry(project, input, removed, createLimits) {
	const entry = checkedEntryRef(input);
	if (typeof input.revisionId !== "string" || !input.revisionId) throw new EditorialError("invalid-request", "Choose a trashed entry.");
	const provider = project.providers.content.find((row) => row.id === entry.providerId);
	const model = provider?.models.find((row) => row.id === entry.modelId);
	if (!provider || !model) throw new EditorialError("not-found", "The entry's content type no longer exists.");
	if (provider.entries.some((row) => row.id === entry.recordId)) throw new EditorialError("invalid-request", "This entry was already restored.");
	const latest = removed.find((revision) => revision.entry.recordId === entry.recordId);
	if (!latest || latest.id !== input.revisionId || latest.entry.providerId !== entry.providerId) throw new EditorialError("revision-conflict", "The trash was changed in the meantime. Try again.");
	const count = provider.entries.filter((row) => row.modelId === model.id).length;
	const limit = createLimits && Object.hasOwn(createLimits, model.id) ? createLimits[model.id] : void 0;
	if (model.document.kind === "single" && count > 0 || limit !== void 0 && count >= limit) throw new EditorialError("forbidden", `${model.document.name} has no room for another entry.`);
	return createContentEntryRecord(model.id, latest.values, { id: entry.recordId });
}
// src/hosted-authoring/providers.ts
/** The wire domains, and the authoring-store domain each one's records live in. */
var HOSTED_PROVIDER_DOMAINS = Object.freeze({
	content: "content",
	mapping: "mapping",
	sitemapper: "sitemap"
});
var field = (payload, key) => payload === null || typeof payload !== "object" ? void 0 : payload[key];
var CONTENT_OPERATIONS = {
	"read-all": (store) => store.readAll(),
	transact: (store, payload) => store.transact(payload),
	"list-models": (store) => store.listModels(),
	"get-model": (store, payload) => store.getModel(field(payload, "id")),
	"count-entries": (store, payload) => store.countEntries(field(payload, "modelId")),
	"get-entry": (store, payload) => store.getEntry(field(payload, "id")),
	"page-entries": (store, payload) => store.pageEntries(field(payload, "modelId"), field(payload, "options") ?? {}),
	"scan-entries": (store, payload) => store.scanEntries(field(payload, "modelId")),
	"put-entry": (store, payload) => store.putEntry(field(payload, "record")),
	"delete-entry": (store, payload) => store.deleteEntry(field(payload, "id")),
	initialize: (store) => store.initialize(),
	"content-ai-status": () => ({
		ok: true,
		value: { configured: false }
	})
};
/** Whether Content changed since a read. Every open editor asks this twice a minute, so it is answered from one record. */
var CONTENT_TOKEN_OPERATION = "mutation-token";
var RECORD_OPERATIONS = {
	list: (store) => store.list(),
	"read-all": (store) => store.readAll(),
	snapshot: (store) => store.snapshot(),
	get: (store, payload) => store.get(field(payload, "id")),
	initialize: (store) => store.initialize()
};
/** Taking an Entry offline, into the trash and back: the same rules and wire names as the local source-host editor. */
var LIFECYCLE_OPERATIONS = [
	"editorial-unpublish",
	"editorial-republish",
	"editorial-trash",
	"editorial-trash-list",
	"editorial-trash-restore"
];
var EDITORIAL_OPERATIONS = [
	"editorial-read",
	"editorial-fields",
	"editorial-revisions",
	"editorial-revision",
	"editorial-compare",
	"editorial-validate",
	"editorial-check",
	"editorial-save",
	"editorial-restore",
	"editorial-publication",
	"editorial-operation"
];
/** The only operations that write: Entry values. Models, Mapping and Sitemap are code-owned, so they are never offered. */
var HOSTED_PROVIDER_WRITES = /* @__PURE__ */ new Set([
	"transact",
	"put-entry",
	"delete-entry",
	"editorial-save",
	"editorial-restore",
	"editorial-unpublish",
	"editorial-republish",
	"editorial-trash",
	"editorial-trash-restore"
]);
var OPERATIONS = {
	content: /* @__PURE__ */ new Set([
		CONTENT_TOKEN_OPERATION,
		...Object.keys(CONTENT_OPERATIONS),
		...EDITORIAL_OPERATIONS,
		...LIFECYCLE_OPERATIONS
	]),
	mapping: new Set(Object.keys(RECORD_OPERATIONS)),
	sitemapper: new Set(Object.keys(RECORD_OPERATIONS))
};
/** Whether `operation` is served on this wire domain, and whether it writes. Undefined: not served. */
function hostedProviderAction(domain, operation) {
	if (!Object.hasOwn(OPERATIONS, domain) || !operation || !OPERATIONS[domain].has(operation)) return void 0;
	return HOSTED_PROVIDER_WRITES.has(operation) ? "write" : "read";
}
/**
* One authoring domain as the stores' record seam. A commit plans on a fresh read and is applied only while the
* domain is still at that read; a write that lands in between is retried on the newer read. An explicit expected
* token that no longer matches is a conflict, never retried.
*/
function authoringRecordTransactions(store, domain, retries = 3) {
	return {
		root: `hosted-authoring:${domain}`,
		snapshot: () => store.snapshot(domain),
		async mutationToken() {
			return (await store.head(domain)).mutationToken;
		},
		async commit(plan, { expectedMutationToken, signal } = {}) {
			for (let attempt = 0;; attempt++) {
				signal?.throwIfAborted();
				const fresh = await store.snapshot(domain);
				if (expectedMutationToken !== void 0 && expectedMutationToken !== fresh.mutationToken) throw new HostedAuthoringError("conflict", "The workspace changed since it was read. Re-read and retry.");
				const next = await plan(structuredClone(fresh));
				const before = new Map(fresh.records.map((record) => [record.id, record.json]));
				const after = new Set(next.records.map((record) => record.id));
				const upserts = next.records.filter((record) => before.get(record.id) !== record.json);
				const deletes = fresh.records.filter((record) => !after.has(record.id)).map((record) => record.id);
				if (!upserts.length && !deletes.length) return next.result;
				try {
					await store.commit(domain, {
						expectedMutationToken: fresh.mutationToken,
						upserts,
						deletes
					});
					return next.result;
				} catch (error) {
					if (!(error instanceof HostedAuthoringError && error.code === "conflict") || expectedMutationToken !== void 0 || attempt >= retries) throw error;
				}
			}
		}
	};
}
/** The stores read their records on opening and again for the question itself; within a request that is one read, until it writes. */
function readOnce(records) {
	let read;
	const snapshot = () => read ??= records.snapshot();
	return {
		root: records.root,
		snapshot,
		mutationToken: async () => (await snapshot()).mutationToken,
		async commit(plan, options) {
			try {
				return await records.commit(plan, options);
			} finally {
				read = void 0;
			}
		}
	};
}
var json$1 = (status, body) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store"
	}
});
var STATUS$1 = {
	validation: 422,
	"unsupported-version": 422,
	blocked: 409,
	conflict: 409,
	"recovery-required": 409,
	"commit-uncertain": 409,
	"not-found": 404,
	unavailable: 503,
	"read-failed": 503,
	"write-failed": 500,
	"transaction-failed": 500
};
var DOMAIN_ERRORS = {
	content: ContentPersistenceError,
	mapping: MappingPersistenceError,
	sitemapper: SitemapPersistenceError
};
function wireError(domain, operation, error) {
	if (error instanceof DOMAIN_ERRORS[domain]) {
		const { code, message, details, operation: own } = error;
		const wireCode = typeof code === "string" ? code : "unknown";
		return json$1(STATUS$1[wireCode] ?? 500, {
			ok: false,
			error: {
				domain,
				operation: typeof own === "string" ? own : operation,
				code: wireCode,
				message: String(message),
				...details === void 0 ? {} : { details }
			}
		});
	}
	if (error instanceof HostedAuthoringError) {
		const code = error.code === "conflict" ? "conflict" : error.code === "invalid" ? "validation" : "unavailable";
		return json$1(STATUS$1[code] ?? 503, {
			ok: false,
			error: {
				domain,
				operation,
				code,
				message: error.message
			}
		});
	}
	return json$1(500, {
		ok: false,
		error: {
			domain,
			operation,
			code: "unknown",
			message: `The hosted ${domain} provider failed unexpectedly. Retry, or reload the workspace.`
		}
	});
}
var refuse$1 = (status, domain, operation, code, message) => json$1(status, {
	ok: false,
	error: {
		domain,
		operation,
		code,
		message
	}
});
/** Answers one provider request. The caller has already checked the session and the action `hostedProviderAction` names. */
async function handleHostedProviderRequest(input) {
	const { request } = input;
	const operation = request.headers.get("x-zudo-composer-operation") ?? "";
	if (!Object.hasOwn(HOSTED_PROVIDER_DOMAINS, input.domain)) return refuse$1(404, input.domain, operation, "not-found", "No such provider.");
	const domain = input.domain;
	if (request.method !== "POST") return refuse$1(405, domain, operation, "invalid-request", "Provider requests are POST.");
	if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return refuse$1(400, domain, operation, "invalid-request", "Send JSON with Content-Type: application/json.");
	if (request.headers.get("x-zudo-composer-workspace") !== input.workspaceId) return refuse$1(400, domain, operation, "invalid-request", `A valid ${domain} workspace header is required.`);
	if (!hostedProviderAction(domain, operation)) return refuse$1(403, domain, operation, "blocked", "This operation is not offered here: models, Mapping and Sitemap are owned by the site's code.");
	const limit = input.maxBodyBytes ?? 2097152;
	const text = await request.text();
	if (new TextEncoder().encode(text).byteLength > limit) return refuse$1(413, domain, operation, "body-too-large", `Request body exceeds the ${limit}-byte limit.`);
	let payload;
	try {
		payload = text === "" ? void 0 : JSON.parse(text);
	} catch {
		return refuse$1(400, domain, operation, "malformed-json", "Request body is not valid JSON.");
	}
	const provenance = {
		actor: { id: input.actorId },
		source: "hosted-authoring"
	};
	try {
		const records = readOnce(authoringRecordTransactions(input.store, HOSTED_PROVIDER_DOMAINS[domain]));
		let result;
		if (domain === "content" && operation === CONTENT_TOKEN_OPERATION) result = contentTokenOf(await input.store.record(HOSTED_PROVIDER_DOMAINS.content, CONTENT_META_RECORD_ID));
		else if (domain === "content") {
			const { validateContentField } = input;
			const store = await TransactionalContentStore.fromRecords(records, void 0, provenance, validateContentField && { validateContentField });
			result = EDITORIAL_OPERATIONS.includes(operation) ? await editorial(store, operation, payload, provenance, input.readPublished) : LIFECYCLE_OPERATIONS.includes(operation) ? await lifecycle(store, operation, payload, input) : await CONTENT_OPERATIONS[operation](store, payload);
		} else {
			const store = domain === "mapping" ? await TransactionalMappingStore.fromRecords(records) : await TransactionalSitemapStore.fromRecords(records);
			result = await RECORD_OPERATIONS[operation](store, payload);
		}
		return json$1(200, {
			ok: true,
			result: result === void 0 ? null : result
		});
	} catch (error) {
		return wireError(domain, operation, error);
	}
}
async function editorial(store, operation, payload, provenance, readPublished) {
	const boundary = createNativeContentEditorial({
		store,
		provenance,
		readPublished: async () => {
			const published = await readPublished?.();
			return published ? {
				...published,
				fence: await store.activationFence()
			} : null;
		}
	});
	const request = payload ?? {};
	try {
		switch (operation) {
			case "editorial-read": return {
				ok: true,
				value: await boundary.readEntry(request)
			};
			case "editorial-fields": return {
				ok: true,
				value: await boundary.readFields(request)
			};
			case "editorial-revisions": return {
				ok: true,
				value: await boundary.listRevisions(request)
			};
			case "editorial-revision": return {
				ok: true,
				value: await boundary.readRevision(request)
			};
			case "editorial-compare": return {
				ok: true,
				value: await boundary.compare(request)
			};
			case "editorial-validate": return {
				ok: true,
				value: await boundary.validateFields(request)
			};
			case "editorial-check": return {
				ok: true,
				value: await boundary.checkValues(request)
			};
			case "editorial-save": return {
				ok: true,
				value: await boundary.saveFields(request)
			};
			case "editorial-restore": return {
				ok: true,
				value: await boundary.restoreRevision(request)
			};
			case "editorial-publication": return {
				ok: true,
				value: await boundary.publicationStatus()
			};
			default: return {
				ok: true,
				value: await boundary.readOperation(request)
			};
		}
	} catch (error) {
		if (!(error instanceof EditorialError)) throw error;
		return {
			ok: false,
			error: {
				code: error.code,
				message: error.message,
				diagnostics: error.diagnostics
			}
		};
	}
}
async function workspaceProject(store, sourceProject) {
	const { models, entries } = await store.readAll();
	const code = sourceProject ? structuredClone(await sourceProject()) : void 0;
	const codeProviderId = code?.providers.content[0]?.id;
	const structure = code && codeProviderId && codeProviderId !== store.provider.id ? renameProvider(code, codeProviderId, store.provider.id) : code;
	return {
		...structure ?? {},
		providers: {
			...structure?.providers ?? {
				compositions: [],
				mappings: [],
				sitemaps: []
			},
			content: [{
				id: store.provider.id,
				models: [...models],
				entries: [...entries]
			}]
		},
		collectionAttachments: structure?.collectionAttachments ?? []
	};
}
function renameProvider(value, from, to) {
	if (Array.isArray(value)) return value.map((item) => renameProvider(item, from, to));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "providerId" && item === from ? to : renameProvider(item, from, to)]));
}
async function lifecycle(store, operation, payload, input) {
	const request = payload ?? {};
	const change = async (decide, retries = 3) => {
		for (let attempt = 0;; attempt++) {
			const { mutationToken } = await store.readAll();
			const step = decide(await workspaceProject(store, input.sourceProject));
			try {
				await store.transact({
					expectedMutationToken: mutationToken,
					operations: [step]
				});
				return;
			} catch (error) {
				if (!(error instanceof ContentPersistenceError && error.code === "conflict") || attempt >= retries) throw error;
			}
		}
	};
	try {
		switch (operation) {
			case "editorial-unpublish": {
				let id = "";
				await change((project) => ({
					kind: "unpublish-entry",
					id: id = unpublishableEntry(project, request).id
				}));
				return {
					ok: true,
					value: {
						id,
						lifecycle: "draft"
					}
				};
			}
			case "editorial-republish": {
				let id = "";
				await change((project) => ({
					kind: "publish-entry",
					id: id = republishableEntry(project, request).id
				}));
				return {
					ok: true,
					value: {
						id,
						lifecycle: "published"
					}
				};
			}
			case "editorial-trash": {
				let id = "";
				await change((project) => ({
					kind: "delete-entry",
					id: id = trashableEntry(project, request).id
				}));
				return {
					ok: true,
					value: { id }
				};
			}
			case "editorial-trash-list": {
				const modelId = field(payload, "modelId");
				if (typeof modelId !== "string" || !modelId) throw new EditorialError("invalid-request", "Choose a content type.");
				return {
					ok: true,
					value: (await store.listRemovedEntries(modelId)).map((revision) => ({
						recordId: revision.entry.recordId,
						revisionId: revision.id,
						values: revision.values,
						editedAt: revision.createdAt
					}))
				};
			}
			default: {
				const { entry } = request;
				const removed = typeof entry?.modelId === "string" ? await store.listRemovedEntries(entry.modelId) : [];
				const createLimits = await input.createLimits?.();
				let id = "";
				try {
					await change((project) => {
						const record = restoredEntry(project, request, removed, createLimits);
						id = record.id;
						return {
							kind: "put-entry",
							record
						};
					});
				} catch (error) {
					if (error instanceof ContentPersistenceError && error.code === "validation" && !error.issues.length) throw new EditorialError("invalid-value", `The entry no longer fits its content type: ${error.message}`);
					throw error;
				}
				return {
					ok: true,
					value: {
						id,
						lifecycle: "draft"
					}
				};
			}
		}
	} catch (cause) {
		const error = siteRefusal(cause) ?? cause;
		if (!(error instanceof EditorialError)) throw error;
		return {
			ok: false,
			error: {
				code: error.code,
				message: error.message,
				diagnostics: error.diagnostics
			}
		};
	}
}
// src/hosted-authoring/publish.ts
var key = (providerId, modelId, recordId) => JSON.stringify([
	providerId,
	modelId,
	recordId
]);
/** The source with every draft Entry the store has never held set to published, and the ids of those Entries. */
function promoteNewDrafts(source, head) {
	const known = new Set([...head.state.providers, ...head.baselineProviders].flatMap((provider) => provider.entries.map((entry) => key(provider.providerId, entry.modelId, entry.id))));
	const promoted = [];
	const providers = source.providers.map((provider) => ({
		...provider,
		entries: provider.entries.map((entry) => {
			if (entry.lifecycle !== "draft" || known.has(key(provider.providerId, entry.modelId, entry.id))) return entry;
			promoted.push(entry.id);
			return {
				...entry,
				lifecycle: "published"
			};
		})
	}));
	return {
		source: {
			...source,
			providers
		},
		promoted
	};
}
async function workspaceContent(store) {
	return TransactionalContentStore.fromRecords(authoringRecordTransactions(store, "content"));
}
/**
* Marks these workspace Entries published, when they are still drafts. An Entry saved again meanwhile, or another
* publish at the same moment, leaves some as they were, so they are looked at until none is left: the next publish
* would take an Entry that stayed a draft off the site.
*/
async function markWorkspaceEntriesPublished(content, ids, attempts = 5) {
	const wanted = new Set(ids);
	for (let attempt = 0; wanted.size && attempt < attempts; attempt++) {
		const entries = (await content.readAll()).entries.filter((entry) => wanted.has(entry.id) && entry.lifecycle === "draft");
		if (!entries.length) return;
		await content.reconcilePublication(entries.map((entry) => ({
			ref: {
				providerId: WORKSPACE_CONTENT_PROVIDER_ID,
				modelId: entry.modelId,
				recordId: entry.id
			},
			expectedGeneration: entry.generation,
			expectedDigest: contentEntryDigest(entry),
			lifecycle: "published"
		})), await content.activationFence() + 1);
	}
}
// src/hosted-authoring/structure.ts
function plan(current, structure) {
	const operations = [];
	const outcome = {
		models: [],
		removedFields: [],
		entries: []
	};
	for (const model of structure.models) {
		const existing = current.models.find((item) => item.id === model.id);
		if (existing && sameValue(existing.document, model.document)) continue;
		if (existing) {
			if (existing.document.kind !== model.document.kind) throw new HostedAuthoringError("incompatible", `The code changed content type "${model.id}" from ${existing.document.kind} to ${model.document.kind}; the workspace cannot follow that change.`);
			const stored = current.entries.filter((entry) => entry.modelId === model.id);
			for (const field of existing.document.fields) {
				const next = model.document.fields.find((item) => item.id === field.id);
				if (!next) {
					operations.push({
						kind: "remove-field",
						modelId: model.id,
						fieldId: field.id
					});
					outcome.removedFields.push(`${model.id}.${field.key}`);
				} else if (next.kind !== field.kind && stored.some((entry) => Object.hasOwn(entry.values, field.id))) throw new HostedAuthoringError("incompatible", `The code changed field "${model.id}.${field.key}" from ${field.kind} to ${next.kind} while Entries hold values for it; the workspace cannot follow that change.`);
			}
		}
		operations.push({
			kind: "put-model",
			record: {
				...structuredClone(model),
				createdAt: existing?.createdAt ?? model.createdAt
			}
		});
		outcome.models.push(model.id);
	}
	const known = new Set(current.entries.map((entry) => entry.id));
	for (const entry of structure.entries) {
		if (known.has(entry.id)) continue;
		operations.push({
			kind: "put-entry",
			record: {
				...structuredClone(entry),
				lifecycle: "draft"
			}
		});
		outcome.entries.push(entry.id);
	}
	return {
		operations,
		outcome
	};
}
/** Applies `structure` to the workspace's Content, or does nothing when it already matches. One retry on a conflict. */
async function applyWorkspaceStructure(content, structure) {
	for (let attempt = 0;; attempt++) {
		const current = await content.readAll();
		const { operations, outcome } = plan(current, structure);
		if (!operations.length) return outcome;
		try {
			await content.transact({
				expectedMutationToken: current.mutationToken,
				operations
			});
		} catch (error) {
			if (attempt === 0 && error.code === "conflict") continue;
			throw error;
		}
		const published = new Set(structure.entries.filter((entry) => entry.lifecycle === "published").map((entry) => entry.id));
		await markWorkspaceEntriesPublished(content, outcome.entries.filter((id) => published.has(id)));
		return outcome;
	}
}
// src/assets/model/sniff.ts
function startsWith(bytes, signature) {
	return signature.every((value, index) => bytes[index] === value);
}
function sniffAsset(bytes, declaredMimeType) {
	let mimeType;
	if (startsWith(bytes, [
		137,
		80,
		78,
		71,
		13,
		10,
		26,
		10
	])) mimeType = "image/png";
	else if (startsWith(bytes, [
		255,
		216,
		255
	])) mimeType = "image/jpeg";
	else if (startsWith(bytes, [
		71,
		73,
		70,
		56,
		55,
		97
	]) || startsWith(bytes, [
		71,
		73,
		70,
		56,
		57,
		97
	])) mimeType = "image/gif";
	else if (startsWith(bytes, [
		82,
		73,
		70,
		70
	]) && startsWith(bytes.subarray(8), [
		87,
		69,
		66,
		80
	])) mimeType = "image/webp";
	else if (startsWith(bytes, [
		37,
		80,
		68,
		70,
		45
	])) mimeType = "application/pdf";
	else if (startsWith(bytes, [
		80,
		75,
		3,
		4
	])) mimeType = "application/zip";
	else {
		const declared = declaredMimeType?.split(";", 1)[0]?.trim().toLowerCase();
		if ((declared === void 0 ? void 0 : assetKindForMime(declared))?.kind === "text") mimeType = declared;
	}
	if (mimeType === void 0) return void 0;
	const descriptor = ASSET_KINDS[mimeType];
	return descriptor === void 0 ? void 0 : {
		mimeType,
		extension: descriptor.extension
	};
}
// src/assets/library/types.ts
/** Provider-neutral persistence failure. */
var AssetPersistenceError = class extends Error {
	operation;
	code;
	retryable;
	name = "AssetPersistenceError";
	constructor(operation, code, message, retryable, options) {
		super(message, options);
		this.operation = operation;
		this.code = code;
		this.retryable = retryable;
	}
};
Object.freeze({
	folders: true,
	metadata: true,
	replace: true,
	trash: true,
	restore: true,
	exactVersions: true,
	snapshot: true,
	permanentDelete: false
});
// src/assets/library/helpers.ts
var defaultAssetIdFactory = createUuidIdFactory();
/** Build a detached canonical metadata record from upload metadata. */
function createAssetRecord(input, options = {}) {
	const id = options.id ?? (options.idFactory ?? defaultAssetIdFactory)("assets");
	const timestamp = options.timestamp ?? options.now?.() ?? (/* @__PURE__ */ new Date()).toISOString();
	const version = {
		id: input.checksum,
		checksum: input.checksum,
		mimeType: input.mimeType,
		byteLength: input.byteLength,
		url: assetVersionUrl(input.checksum, input.mimeType),
		createdAt: timestamp
	};
	const validation = validateAssetRecord({
		id,
		revision: 1,
		createdAt: timestamp,
		updatedAt: timestamp,
		document: {
			schemaVersion: 1,
			id,
			fileName: input.fileName,
			folderId: input.folderId ?? null,
			note: input.note ?? "",
			state: "active",
			currentVersionId: version.id,
			versions: [version]
		}
	});
	if (!validation.ok) throw new TypeError(validation.issue.message);
	return validation.value;
}
function summarizeAsset(record) {
	const version = currentAssetVersion(record);
	return {
		id: record.id,
		fileName: record.document.fileName,
		mimeType: version.mimeType,
		byteLength: version.byteLength,
		checksum: version.checksum,
		versionId: version.id,
		url: version.url,
		authoringUrl: assetAuthoringUrl(record.id),
		folderId: record.document.folderId,
		note: record.document.note,
		state: record.document.state,
		revision: record.revision,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt
	};
}
function currentAssetVersion(record) {
	const version = record.document.versions.find(({ id }) => id === record.document.currentVersionId);
	if (!version) throw new TypeError("Assets current version is missing.");
	return version;
}
/**
* The folders with `folder` moved to position `index` among the active folders
* of its parent. Null when that position does not exist.
*/
function placeAssetFolder(folders, folder, index) {
	const placed = folders.filter(({ id }) => id !== folder.id);
	const siblings = placed.filter((item) => item.parentId === folder.parentId && item.state === "active");
	if (!Number.isSafeInteger(index) || index < 0 || index > siblings.length) return null;
	const before = siblings[index];
	placed.splice(before ? placed.indexOf(before) : placed.length, 0, folder);
	return placed;
}
/** Newest updated Assets first; equal timestamps use ascending id order. */
function compareAssetSummariesNewestFirst(a, b) {
	if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
	if (a.id === b.id) return 0;
	return a.id < b.id ? -1 : 1;
}
// src/hosted-authoring/asset-protocol.ts
/** Wire names: identical to the dev server's, so the app's file-provider asset store talks to either. */
var HOSTED_ASSET_HEADERS = Object.freeze({
	capability: "x-zudo-composer-capability",
	operation: "x-zudo-composer-asset-operation",
	fileName: "x-zudo-composer-asset-file-name",
	recordId: "x-zudo-composer-asset-record-id",
	metadata: "x-zudo-composer-asset-metadata"
});
// src/hosted-authoring/assets.ts
var CATALOG_ID = "catalog";
var EMPTY_TOKEN = "0".repeat(64);
var hostedAssetObjectKey = (checksum) => `assets/${checksum}`;
var error = (operation, code, message) => new AssetPersistenceError(operation, code, message, code === "read-failed" || code === "write-failed");
var hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
var randomToken = () => hex(crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32)).buffer);
var HostedAssetStore = class {
	options;
	provider = {
		id: "asset-files",
		label: "Project files"
	};
	createId;
	now;
	constructor(options) {
		this.options = options;
		this.createId = options.createId ?? createUuidIdFactory();
		this.now = options.now ?? (() => (/* @__PURE__ */ new Date()).toISOString());
	}
	async snapshot() {
		const record = (await this.options.store.snapshot("assets")).records.find((item) => item.id === CATALOG_ID);
		if (!record) return {
			schemaVersion: 1,
			mutationToken: EMPTY_TOKEN,
			records: [],
			folders: []
		};
		let raw;
		try {
			raw = JSON.parse(record.json);
		} catch {}
		if (!validateAssetSnapshot(raw)) throw error("snapshot", "recovery-required", "The hosted Assets catalog is not valid. It is kept as it is for recovery.");
		return raw;
	}
	async initialize() {
		try {
			return {
				status: "ready",
				summaries: await this.list()
			};
		} catch (cause) {
			if (cause instanceof AssetPersistenceError && cause.code === "recovery-required") return {
				status: "recovery-required",
				summaries: [],
				recovery: {
					kind: "quarantined",
					reason: "invalid",
					sourcePreserved: true,
					affectedRecordIds: [],
					message: cause.message
				}
			};
			throw cause;
		}
	}
	async list(options = {}) {
		if (!isPlainObject(options) || Object.keys(options).some((key) => !["state", "folderId"].includes(key)) || options.state !== void 0 && ![
			"active",
			"trash",
			"all"
		].includes(options.state) || options.folderId !== void 0 && options.folderId !== null && !isSafeRecordId(options.folderId)) throw error("list", "validation", "Invalid Assets list options.");
		return (await this.snapshot()).records.filter(({ document }) => (options.state === "all" || document.state === (options.state ?? "active")) && (options.folderId === void 0 || document.folderId === options.folderId)).map(summarizeAsset).sort(compareAssetSummariesNewestFirst);
	}
	async get(id) {
		if (!isSafeRecordId(id)) throw error("get", "validation", "Invalid Assets id.");
		const record = (await this.snapshot()).records.find((item) => item.id === id);
		if (!record) return {
			status: "not-found",
			id
		};
		return await this.options.bucket.head(hostedAssetObjectKey(currentAssetVersion(record).checksum)) ? {
			status: "loaded",
			record
		} : {
			status: "bytes-missing",
			record,
			reason: "missing"
		};
	}
	async upload(input) {
		if (!isValidAssetFileName(input.fileName)) throw error("put", "validation", "Assets filename must be bounded safe display metadata.");
		if (input.note !== void 0 && (typeof input.note !== "string" || input.note.length > 1e4)) throw error("put", "validation", "Assets note must be a string of at most 10,000 characters.");
		const staged = await this.stage(input.bytes, input.declaredMimeType);
		return this.mutate("put", input.expectedMutationToken, (snapshot) => {
			const record = createAssetRecord({
				fileName: input.fileName,
				folderId: input.folderId,
				note: input.note,
				mimeType: staged.mimeType,
				checksum: staged.checksum,
				byteLength: staged.byteLength
			}, {
				id: this.mintId(snapshot, "assets"),
				timestamp: this.now()
			});
			snapshot.records.push(record);
			return record;
		});
	}
	async replace(id, bytes, declaredMimeType, precondition) {
		this.assertPrecondition(precondition);
		const staged = await this.stage(bytes, declaredMimeType);
		return this.mutate("replace", precondition.expectedMutationToken, (snapshot) => {
			const record = this.requireRecord(snapshot, id, precondition);
			if (record.document.state !== "active") throw error("replace", "validation", "Restore the asset before replacing it.");
			const version = {
				id: staged.checksum,
				checksum: staged.checksum,
				byteLength: staged.byteLength,
				mimeType: staged.mimeType,
				url: assetVersionUrl(staged.checksum, staged.mimeType),
				createdAt: this.timestamp(record.updatedAt)
			};
			if (!record.document.versions.some((item) => item.id === version.id)) record.document.versions.push(version);
			record.document.currentVersionId = version.id;
			this.bump(record);
			return record;
		});
	}
	updateMetadata(id, patch, precondition) {
		if (!isPlainObject(patch) || !Object.keys(patch).length || Object.keys(patch).some((key) => ![
			"fileName",
			"folderId",
			"note"
		].includes(key))) return Promise.reject(error("metadata", "validation", "Unsupported or empty metadata patch."));
		return this.editRecord("metadata", id, precondition, (record) => {
			if (record.document.state !== "active") throw error("metadata", "validation", "Restore the asset before editing it.");
			Object.assign(record.document, structuredClone(patch));
		});
	}
	trash(id, precondition) {
		return this.editRecord("trash", id, precondition, (record) => {
			record.document.state = "trash";
		});
	}
	restore(id, precondition) {
		return this.editRecord("restore", id, precondition, (record) => {
			record.document.state = "active";
		});
	}
	createFolder(input, expectedMutationToken) {
		if (!isPlainObject(input) || Object.keys(input).some((key) => ![
			"name",
			"parentId",
			"index"
		].includes(key)) || !("name" in input) || !("parentId" in input)) return Promise.reject(error("folder", "validation", "Folder input requires name and parentId."));
		if (typeof expectedMutationToken !== "string") return Promise.reject(error("folder", "validation", "Folder creation requires a snapshot mutation token."));
		return this.mutate("folder", expectedMutationToken, (snapshot) => {
			const timestamp = this.now();
			const folder = {
				id: this.mintId(snapshot, "folder"),
				name: input.name,
				parentId: input.parentId,
				state: "active",
				revision: 1,
				createdAt: timestamp,
				updatedAt: timestamp
			};
			snapshot.folders.push(folder);
			if (input.index !== void 0) this.placeFolder(snapshot, folder, input.index);
			return folder;
		});
	}
	updateFolder(id, patch, precondition) {
		if (!isPlainObject(patch) || !Object.keys(patch).length || Object.keys(patch).some((key) => ![
			"name",
			"parentId",
			"index"
		].includes(key))) return Promise.reject(error("folder", "validation", "Unsupported or empty folder patch."));
		if (patch.index !== void 0 && precondition?.expectedMutationToken === void 0) return Promise.reject(error("folder", "validation", "Indexed folder moves require the snapshot token."));
		return this.editFolder(id, precondition, (folder, snapshot) => {
			if (folder.state !== "active") throw error("folder", "validation", "Restore the folder before editing it.");
			const { index, ...metadata } = structuredClone(patch);
			Object.assign(folder, metadata);
			if (index !== void 0) this.placeFolder(snapshot, folder, index);
		});
	}
	trashFolder(id, precondition) {
		return this.editFolder(id, precondition, (folder, snapshot) => {
			if (snapshot.folders.some((child) => child.parentId === id && child.state === "active") || snapshot.records.some(({ document }) => document.folderId === id && document.state === "active")) throw error("folder", "validation", "Move or trash active children before trashing a folder.");
			folder.state = "trash";
		});
	}
	restoreFolder(id, precondition) {
		return this.editFolder(id, precondition, (folder) => {
			folder.state = "active";
		});
	}
	async resolveVersion(ref) {
		return this.resolve(await this.snapshot(), ref);
	}
	async pinManifest(refs) {
		if (!Array.isArray(refs)) throw error("pin", "validation", "Assets manifest requires an array of exact-version references.");
		const snapshot = await this.snapshot(), pins = /* @__PURE__ */ new Map();
		for (const ref of refs) {
			const pin = await this.resolve(snapshot, ref);
			pins.set(JSON.stringify([
				pin.providerId,
				pin.assetId,
				pin.versionId
			]), pin);
		}
		return {
			schemaVersion: 1,
			pins: [...pins.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, pin]) => pin)
		};
	}
	/** The bytes behind an `/uploaded-assets/…` address: an exact version URL, or an Entry's `asset-<id>` reference. */
	async serve(pathname) {
		const pin = /^(.*)\/sha256-([a-f0-9]{64})$/.exec(pathname);
		const address = pin?.[1] ?? pathname;
		if (ASSET_AUTHORING_URL_PATTERN.test(address)) {
			const record = (await this.snapshot()).records.find((item) => item.id === address.slice(23));
			const version = record?.document.state === "active" ? record.document.versions.find((item) => item.id === (pin?.[2] ?? record.document.currentVersionId)) : void 0;
			return version ? new Response(null, {
				status: 307,
				headers: {
					location: version.url,
					"cache-control": "no-store"
				}
			}) : new Response(null, {
				status: 404,
				headers: { "cache-control": "no-store" }
			});
		}
		const match = /^\/uploaded-assets\/sha256-([a-f0-9]{64})\.([a-z0-9]+)$/.exec(pathname);
		if (!match) return null;
		const contentType = ASSET_CONTENT_TYPE_BY_EXTENSION[match[2]];
		const object = contentType && (await this.snapshot()).records.some((record) => record.document.versions.some((version) => version.url === pathname)) ? await this.options.bucket.get(hostedAssetObjectKey(match[1])) : null;
		if (!contentType || !object?.body) return new Response(null, {
			status: 404,
			headers: { "cache-control": "no-store" }
		});
		const disposition = assetContentDisposition(contentType, match[1]);
		return new Response(object.body, { headers: {
			"content-type": contentType,
			"cache-control": "private, max-age=31536000, immutable",
			"x-content-type-options": "nosniff",
			"content-security-policy": "default-src 'none'; sandbox",
			...disposition ? { "content-disposition": disposition } : {}
		} });
	}
	async stage(bytes, declaredMimeType) {
		if (!bytes.length || bytes.length > 26214400) throw error("put", "validation", `An upload must be 1 to ${ASSET_MAX_BYTE_LENGTH} bytes.`);
		const sniffed = sniffAsset(bytes, declaredMimeType || void 0);
		if (!sniffed) throw error("put", "validation", "Assets signature is not allowed or does not match its metadata.");
		const checksum = hex(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
		if (!await this.options.bucket.head(hostedAssetObjectKey(checksum))) await this.options.bucket.put(hostedAssetObjectKey(checksum), bytes, {
			httpMetadata: { contentType: sniffed.mimeType },
			sha256: checksum
		});
		return {
			checksum,
			byteLength: bytes.length,
			mimeType: sniffed.mimeType
		};
	}
	/** `edit` checks the revision of what it changes, so a write to anything else in between only asks for another look. An explicit expected token that no longer matches is a conflict, never retried. */
	async mutate(operation, expectedToken, edit, retries = 3) {
		if (expectedToken !== void 0 && !isValidAssetChecksum(expectedToken)) throw error(operation, "validation", "Expected Assets snapshot token must be a valid token.");
		for (let attempt = 0;; attempt++) {
			const head = await this.options.store.head("assets");
			const snapshot = await this.snapshot();
			if (expectedToken !== void 0 && expectedToken !== snapshot.mutationToken) throw error(operation, "conflict", "Assets snapshot changed; reload before retrying.");
			const result = edit(snapshot);
			snapshot.mutationToken = randomToken();
			if (!validateAssetSnapshot(snapshot)) throw error(operation, "validation", "Invalid Assets metadata graph: check names, revisions, versions, folder parents, cycles, collisions and trash state.");
			try {
				await this.options.store.commit("assets", {
					expectedMutationToken: head.mutationToken,
					upserts: [{
						id: CATALOG_ID,
						json: JSON.stringify(snapshot)
					}],
					deletes: []
				});
				return structuredClone(result);
			} catch (cause) {
				if (cause.code !== "conflict") throw cause;
				if (attempt >= retries) throw error(operation, "conflict", "Assets changed while saving; reload before retrying.");
			}
		}
	}
	editRecord(operation, id, precondition, edit) {
		this.assertPrecondition(precondition);
		return this.mutate(operation, precondition.expectedMutationToken, (snapshot) => {
			const record = this.requireRecord(snapshot, id, precondition);
			edit(record);
			this.bump(record);
			return record;
		});
	}
	editFolder(id, precondition, edit) {
		this.assertPrecondition(precondition);
		return this.mutate("folder", precondition.expectedMutationToken, (snapshot) => {
			const folder = snapshot.folders.find((item) => item.id === id);
			if (!folder) throw error("folder", "not-found", "Assets folder does not exist.");
			if (folder.revision !== precondition.expectedRevision) throw error("folder", "conflict", "Assets folder changed; reload before retrying.");
			edit(folder, snapshot);
			this.bump(folder);
			return folder;
		});
	}
	placeFolder(snapshot, folder, index) {
		const placed = placeAssetFolder(snapshot.folders, folder, index);
		if (!placed) throw error("folder", "validation", "Folder insertion index is outside the current sibling list.");
		snapshot.folders = placed;
	}
	assertPrecondition(value) {
		if (!isPlainObject(value) || !isAssetRevision(value.expectedRevision) || Object.keys(value).some((key) => !["expectedRevision", "expectedMutationToken"].includes(key)) || value.expectedMutationToken !== void 0 && !isValidAssetChecksum(value.expectedMutationToken)) throw error("metadata", "validation", "An explicit expected metadata revision and valid optional snapshot token are required.");
	}
	requireRecord(snapshot, id, precondition) {
		const record = snapshot.records.find((item) => item.id === id);
		if (!record) throw error("metadata", "not-found", "Assets asset does not exist.");
		if (record.revision !== precondition.expectedRevision || precondition.expectedMutationToken !== void 0 && precondition.expectedMutationToken !== snapshot.mutationToken) throw error("metadata", "conflict", "Assets changed; reload before retrying.");
		return record;
	}
	async resolve(snapshot, ref) {
		if (!ref || ref.providerId !== this.provider.id || !isSafeRecordId(ref.assetId) || !/^[a-f0-9]{64}$/.test(ref.versionId)) throw error("pin", "validation", "Invalid provider-qualified Assets version reference.");
		const record = snapshot.records.find((item) => item.id === ref.assetId);
		const version = record?.document.versions.find((item) => item.id === ref.versionId);
		if (!record || !version) throw error("pin", "not-found", `Exact Assets version is not retained (asset "${ref.assetId}").`);
		if (!await this.options.bucket.head(hostedAssetObjectKey(version.checksum))) throw error("pin", "bytes-missing", `Exact Assets version bytes are missing (asset "${record.id}").`);
		return {
			providerId: this.provider.id,
			assetId: record.id,
			versionId: version.id,
			checksum: version.checksum,
			byteLength: version.byteLength,
			mimeType: version.mimeType,
			url: version.url
		};
	}
	timestamp(previous) {
		const now = this.now();
		return now > previous ? now : previous;
	}
	bump(value) {
		value.revision += 1;
		value.updatedAt = this.timestamp(value.updatedAt);
	}
	mintId(snapshot, hint) {
		for (let attempt = 0; attempt < 16; attempt++) {
			const id = this.createId(hint);
			if (isSafeRecordId(id) && !snapshot.records.some((item) => item.id === id) && !snapshot.folders.some((item) => item.id === id)) return id;
		}
		throw error("put", "write-failed", "Could not mint an unused Assets id.");
	}
};
var FIELDS = {
	initialize: [],
	get: [],
	snapshot: [],
	list: ["state", "folderId"],
	upload: [
		"folderId",
		"note",
		"expectedMutationToken"
	],
	replace: ["precondition"],
	delete: ["precondition"],
	trash: ["precondition"],
	restore: ["precondition"],
	metadata: ["patch", "precondition"],
	"create-folder": ["input", "expectedMutationToken"],
	"update-folder": ["patch", "precondition"],
	"trash-folder": ["precondition"],
	"restore-folder": ["precondition"],
	"resolve-version": ["ref"],
	"pin-manifest": ["refs"]
};
var READS = /* @__PURE__ */ new Set([
	"initialize",
	"list",
	"get",
	"snapshot",
	"resolve-version",
	"pin-manifest"
]);
/** Which grant an asset operation needs; anything unknown is checked as a write and then refused. */
function hostedAssetAction(operation) {
	return operation !== null && READS.has(operation) ? "read" : "write";
}
var STATUS = {
	validation: 400,
	"not-found": 404,
	conflict: 409,
	blocked: 403,
	"bytes-missing": 409,
	"recovery-required": 409
};
var answer = (status, body) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store"
	}
});
/**
* One asset protocol request (`POST`), already signed in. Deleting is trashing, and clearing is refused: the library
* has no permanent purge.
*/
async function handleHostedAssetRequest(assets, request, maxBodyBytes = ASSET_MAX_BYTE_LENGTH) {
	const operation = request.headers.get(HOSTED_ASSET_HEADERS.operation) ?? "";
	const fail = (status, code, message) => answer(status, {
		ok: false,
		error: {
			code,
			message,
			operation
		}
	});
	if (request.method !== "POST") return fail(405, "invalid-request", "Assets requests are POST.");
	if (operation === "clear") return fail(403, "blocked", "Permanent purge is unavailable. Trash individual assets instead.");
	if (!Object.hasOwn(FIELDS, operation)) return fail(400, "invalid-request", "A valid assets operation header is required.");
	const binary = operation === "upload" || operation === "replace";
	const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
	if (!binary && contentType !== "application/json") return fail(415, "invalid-request", "Send JSON with Content-Type: application/json.");
	if (Number(request.headers.get("content-length") ?? "0") > maxBodyBytes) return fail(413, "body-too-large", `Upload exceeds the ${maxBodyBytes}-byte limit. Choose a smaller file.`);
	try {
		let data = {};
		let bytes = /* @__PURE__ */ new Uint8Array();
		if (binary) {
			bytes = new Uint8Array(await request.arrayBuffer());
			if (bytes.length > maxBodyBytes) return fail(413, "body-too-large", `Upload exceeds the ${maxBodyBytes}-byte limit. Choose a smaller file.`);
			const header = request.headers.get(HOSTED_ASSET_HEADERS.metadata);
			if (header !== null) data = JSON.parse(decodeURIComponent(header));
		} else {
			const text = await request.text();
			data = text ? JSON.parse(text) : {};
		}
		if (!isPlainObject(data) || Object.keys(data).some((key) => !FIELDS[operation].includes(key))) return fail(400, "validation", "Unsupported Assets request field.");
		const id = request.headers.get(HOSTED_ASSET_HEADERS.recordId) ?? "";
		const d = data;
		let result;
		switch (operation) {
			case "initialize":
				result = await assets.initialize();
				break;
			case "list":
				result = await assets.list(data);
				break;
			case "snapshot":
				result = await assets.snapshot();
				break;
			case "get":
				result = await assets.get(id);
				break;
			case "delete":
				await assets.trash(id, d.precondition);
				result = true;
				break;
			case "trash":
				result = await assets.trash(id, d.precondition);
				break;
			case "restore":
				result = await assets.restore(id, d.precondition);
				break;
			case "metadata":
				result = await assets.updateMetadata(id, d.patch, d.precondition);
				break;
			case "create-folder":
				result = await assets.createFolder(d.input, d.expectedMutationToken);
				break;
			case "update-folder":
				result = await assets.updateFolder(id, d.patch, d.precondition);
				break;
			case "trash-folder":
				result = await assets.trashFolder(id, d.precondition);
				break;
			case "restore-folder":
				result = await assets.restoreFolder(id, d.precondition);
				break;
			case "resolve-version":
				result = await assets.resolveVersion(d.ref);
				break;
			case "pin-manifest":
				result = await assets.pinManifest(d.refs);
				break;
			case "replace":
				result = await assets.replace(id, bytes, contentType, d.precondition);
				break;
			case "upload": {
				let fileName;
				try {
					fileName = decodeURIComponent(request.headers.get(HOSTED_ASSET_HEADERS.fileName) ?? "");
				} catch {
					fileName = void 0;
				}
				if (!fileName) return fail(400, "invalid-request", "A valid encoded assets filename header is required.");
				result = await assets.upload({
					fileName,
					declaredMimeType: contentType,
					bytes,
					folderId: d.folderId,
					note: d.note,
					expectedMutationToken: d.expectedMutationToken
				});
				break;
			}
		}
		return answer(200, {
			ok: true,
			result
		});
	} catch (cause) {
		if (cause instanceof SyntaxError || cause instanceof URIError) return fail(400, "validation", "The Assets request could not be read.");
		if (cause instanceof AssetPersistenceError) return fail(STATUS[cause.code] ?? 500, cause.code, cause.message);
		throw cause;
	}
}
// src/hosted-authoring/mcp-access.ts
var AUTHORING_SCOPES = [
	"mcp:read",
	"mcp:propose",
	"mcp:edit",
	"mcp:bulk",
	"mcp:lifecycle",
	"mcp:assets",
	"mcp:publish",
	"mcp:audit"
];
function existingAuthoringWorkspace(store, workspaceId) {
	return {
		workspaceId,
		async snapshot() {
			requireMcp(store.verifyExisting, "configuration_required");
			await store.verifyExisting();
			return store.snapshot("content");
		},
		current: async () => (await store.head("content")).mutationToken,
		commit: store.commitReviewed?.bind(store),
		receipt: store.reviewedDigest?.bind(store)
	};
}
var McpRefusal = class extends Error {};
function requireMcp(value, code = "access_denied") {
	if (!value) throw new McpRefusal(code);
}
function safePath(path) {
	return /^\/(?!\/)[^?#\\\s<>]*$/.test(path) && !/data:|bearer|%0[ad]/i.test(path);
}
var fingerprint = (value) => recordDigest(canonicalSerialize(value));
async function access(options) {
	const grant = await options.authorize();
	const target = options.target;
	requireMcp(grant?.kind === "app" && grant.userId && grant.grantId && grant.clientId && (grant.role === "member" || grant.role === "admin") && grant.issuer === target.issuer && grant.resource === target.resource && grant.projectId === target.projectId && grant.environment === target.environment && grant.workspaceId === target.workspaceId && options.workspace.workspaceId === target.workspaceId);
	const policy = await options.policy(grant);
	requireMcp(policy.revision);
	const scopes = AUTHORING_SCOPES.filter((scope) => grant.scopes.includes(scope) && policy.scopes.includes(scope) && (grant.role === "admin" || scope !== "mcp:publish" && scope !== "mcp:audit"));
	const has = (...needed) => needed.every((scope) => scopes.includes(scope));
	requireMcp(has("mcp:read"));
	return {
		grant,
		policy,
		scopes,
		binding: await fingerprint({
			target,
			actor: grant.userId,
			client: grant.clientId,
			grant: grant.grantId,
			role: grant.role,
			policy: policy.revision,
			scopes
		}),
		has
	};
}
// src/hosted-authoring/mcp-ledger.ts
/** Operator provisioned on a separate private database. Never executed by opening a ledger. */
var AUTHORING_LEDGER_SCHEMA = "CREATE TABLE composer_mcp_v1 (id TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), expires INTEGER NOT NULL, claim TEXT UNIQUE)";
function createD1AuthoringLedger(db) {
	return {
		async list(target) {
			return (await db.prepare(`SELECT id AS operationId, json_extract(value, '$.kind') AS kind,
          json_extract(value, '$.audit.recorded') AS recorded, json_extract(value, '$.audit.affected') AS affected,
          json_extract(value, '$.audit.digest') AS digest, json_extract(value, '$.audit.state') AS state
        FROM composer_mcp_v1 WHERE claim IS NOT NULL AND json_extract(value, '$.target.issuer') = ?
          AND json_extract(value, '$.target.resource') = ? AND json_extract(value, '$.target.projectId') = ?
          AND json_extract(value, '$.target.environment') = ? AND json_extract(value, '$.target.workspaceId') = ?
        ORDER BY recorded DESC, id LIMIT 250`).bind(target.issuer, target.resource, target.projectId, target.environment, target.workspaceId).all()).results ?? [];
		},
		async read(id) {
			const row = await db.prepare("SELECT version, value FROM composer_mcp_v1 WHERE id=?").bind(id).first();
			return row ? {
				version: row.version,
				value: JSON.parse(row.value)
			} : null;
		},
		async write(id, version, value, expires, claim) {
			const json = JSON.stringify(value);
			requireMcp(new TextEncoder().encode(json).length <= 19e5, "too_large");
			const next = crypto.randomUUID();
			const statement = version === null ? db.prepare("INSERT INTO composer_mcp_v1(id,version,value,expires) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(id, next, json, expires) : db.prepare(`UPDATE composer_mcp_v1 SET version=?1,value=?2,claim=coalesce(?3,claim)
            WHERE id=?4 AND version=?5 AND expires=?6 AND (?3 IS NULL OR (claim IS NULL AND expires>?7
            AND NOT EXISTS(SELECT 1 FROM composer_mcp_v1 WHERE claim=?3)))`).bind(next, json, claim ?? null, id, version, expires, Date.now());
			return (await db.batch([statement]))[0]?.meta?.changes === 1;
		}
	};
}
// src/hosted-content/mcp.ts
/** Protocol versions this core speaks, newest first. */
var MCP_PROTOCOL_VERSIONS = [
	"2025-11-25",
	"2025-06-18",
	"2025-03-26"
];
var record = (value) => !!value && typeof value === "object" && !Array.isArray(value);
/** The transport-neutral JSON-RPC dispatcher: initialize, ping, tools/list and tools/call. */
function createMcpDispatcher(options) {
	let phase = options.lifecycle === "stateless" ? "ready" : "new";
	let session = typeof options.session === "function" ? null : options.session;
	const tools = async () => session ??= await options.session();
	const reply = (id, body, invalid = false) => ({
		kind: "reply",
		invalid,
		response: {
			jsonrpc: "2.0",
			id,
			...body
		}
	});
	const error = (code, message) => ({ error: {
		code,
		message
	} });
	const unavailable = () => error(-32603, "Service unavailable");
	async function dispatch(method, params) {
		if (method === "ping") return { result: {} };
		if (method === "initialize" && (options.lifecycle === "stateless" || phase === "new")) {
			const requested = params.protocolVersion;
			if (typeof requested !== "string" || !record(params.clientInfo) || !params.clientInfo.name || !params.capabilities) return error(-32602, "Invalid initialization");
			if (options.lifecycle === "stateful") phase = "waiting";
			return { result: {
				protocolVersion: MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: options.serverInfo,
				...options.instructions ? { instructions: options.instructions } : {}
			} };
		}
		if (phase !== "ready") return error(-32600, "Not initialized");
		if (method === "tools/list") {
			const list = await (await tools()).list();
			return list ? { result: list } : unavailable();
		}
		if (method !== "tools/call") return error(-32601, "Method not found");
		if (typeof params.name !== "string") return error(-32602, "Invalid tool name");
		const response = await (await tools()).call(params.name, params.arguments === void 0 ? {} : params.arguments);
		return { result: {
			isError: !response.ok,
			structuredContent: response,
			content: [{
				type: "text",
				text: JSON.stringify(response)
			}]
		} };
	}
	return { async receive(message) {
		if (!record(message) || message.jsonrpc !== "2.0") return reply(null, error(-32600, "Invalid request"), true);
		if (typeof message.method !== "string") {
			if (options.acceptResponses && Object.hasOwn(message, "id")) return { kind: "accepted" };
			return reply(null, error(-32600, "Invalid request"), true);
		}
		if (!Object.hasOwn(message, "id")) {
			if (message.method === "notifications/initialized" && phase === "waiting") phase = "ready";
			return { kind: "accepted" };
		}
		const id = message.id;
		if (typeof id !== "string" && !Number.isSafeInteger(id)) return reply(null, error(-32600, "Invalid request id"), true);
		const params = record(message.params) ? message.params : {};
		try {
			return reply(id, await dispatch(message.method, params));
		} catch {
			return reply(id, unavailable());
		}
	} };
}
/**
* MCP Streamable HTTP, stateless: one JSON-RPC message per POST with a JSON response, no Mcp-Session-Id and no
* server stream (GET and DELETE answer 405). Every request is authenticated again, so a revoked or expired grant
* stops working on the next call.
*/
function createStreamableHttpMcpHandler(options) {
	const maxBody = options.maxBodyBytes ?? 262144;
	const challenge = options.challenge ?? "Bearer realm=\"composer-mcp\"";
	const challengeFor = (request) => typeof challenge === "function" ? challenge(request) : challenge;
	const serverInfo = options.serverInfo ?? {
		name: "zudo-composer-hosted",
		version: "1.0.0"
	};
	const json = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), {
		status,
		headers: {
			...body === null ? {} : { "content-type": "application/json; charset=utf-8" },
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
			...headers
		}
	});
	const rpcError = (code, message, status) => json(status, {
		jsonrpc: "2.0",
		id: null,
		error: {
			code,
			message
		}
	});
	return async function handle(request) {
		const origin = request.headers.get("origin");
		if (origin !== null && !options.allowedOrigins.includes(origin)) return json(403, {
			error: "forbidden",
			message: "Origin not allowed"
		});
		if (request.method === "GET" || request.method === "DELETE") return json(405, {
			error: "method-not-allowed",
			message: "This server offers no stream and no session to end."
		}, { allow: "POST" });
		if (request.method !== "POST") return json(405, {
			error: "method-not-allowed",
			message: "Use POST"
		}, { allow: "POST" });
		const accept = request.headers.get("accept") ?? "";
		if (!/application\/json|\*\/\*/.test(accept) || !/text\/event-stream|\*\/\*/.test(accept)) return json(406, {
			error: "not-acceptable",
			message: "Accept must list application/json and text/event-stream"
		});
		if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json(415, {
			error: "unsupported-media-type",
			message: "Send application/json"
		});
		const version = request.headers.get("mcp-protocol-version");
		if (version !== null && !MCP_PROTOCOL_VERSIONS.includes(version)) return json(400, {
			error: "unsupported-protocol-version",
			supported: MCP_PROTOCOL_VERSIONS
		});
		const grant = await options.authenticate(request);
		if (!grant) return json(401, {
			error: "unauthorized",
			message: "A valid bearer credential is required"
		}, { "www-authenticate": challengeFor(request) });
		const tooLarge = () => rpcError(-32600, "Request exceeds size limit", 413);
		if (Number(request.headers.get("content-length")) > maxBody) return tooLarge();
		let text = "";
		const reader = request.body?.getReader();
		if (reader) {
			const decoder = new TextDecoder("utf-8", { fatal: true });
			let bytes = 0;
			try {
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					bytes += value.byteLength;
					if (bytes > maxBody) {
						await reader.cancel().catch(() => void 0);
						return tooLarge();
					}
					text += decoder.decode(value, { stream: true });
				}
				text += decoder.decode();
			} catch {
				return rpcError(-32700, "Parse error", 400);
			}
		}
		let message;
		try {
			message = JSON.parse(text);
		} catch {
			return rpcError(-32700, "Parse error", 400);
		}
		if (Array.isArray(message)) return rpcError(-32600, "Batches are not supported", 400);
		const receipt = await createMcpDispatcher({
			lifecycle: "stateless",
			serverInfo,
			instructions: options.instructions,
			acceptResponses: true,
			session: () => options.session(grant, { protocolVersion: version ?? "2025-03-26" })
		}).receive(message);
		if (receipt.kind === "accepted") return json(202, null);
		if (options.authoring) {
			const body = receipt.response;
			if ("result" in body && record(body.result)) {
				const result = body.result.structuredContent;
				if (record(result) && result.ok === false && record(result.error) && result.error.code === "access_denied") return json(403, body, { "www-authenticate": challengeFor(request) + ", error=\"insufficient_scope\"" });
			}
			if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 262144) return rpcError(-32603, "Response exceeds size limit", 413);
		}
		return json(receipt.invalid ? 400 : 200, receipt.response);
	};
}
var ref$1 = {
	type: "object",
	additionalProperties: false,
	required: [
		"providerId",
		"modelId",
		"recordId"
	],
	properties: {
		providerId: {
			type: "string",
			minLength: 1
		},
		modelId: {
			type: "string",
			minLength: 1
		},
		recordId: {
			type: "string",
			minLength: 1
		}
	}
};
var modelRef = {
	type: "object",
	additionalProperties: false,
	required: ["providerId", "modelId"],
	properties: {
		providerId: {
			type: "string",
			minLength: 1
		},
		modelId: {
			type: "string",
			minLength: 1
		}
	}
};
var perspective$1 = {
	type: "string",
	enum: ["working", "published"]
};
var page$1 = {
	cursor: {
		type: "string",
		maxLength: 200
	},
	limit: {
		type: "integer",
		minimum: 1,
		maximum: 50
	}
};
var object = (properties = {}, required = []) => ({
	type: "object",
	additionalProperties: false,
	properties,
	required
});
var HOSTED_MCP_TOOLS = [
	{
		name: "composer_guide",
		profile: "read",
		description: "Site, access, capabilities and the current working and published identities. Call first.",
		inputSchema: object()
	},
	{
		name: "composer_models_list",
		profile: "read",
		description: "Content models visible to this grant, with their fields and which fields a proposal may change.",
		inputSchema: object()
	},
	{
		name: "composer_entries_list",
		profile: "read",
		description: "Entries of one model in the working or published perspective.",
		inputSchema: object({
			model: modelRef,
			perspective: perspective$1,
			...page$1
		}, ["model"])
	},
	{
		name: "composer_entry_get",
		profile: "read",
		description: "One Entry's values and the opaque `expected` precondition a proposal quotes back.",
		inputSchema: object({
			entry: ref$1,
			perspective: perspective$1
		}, ["entry"])
	},
	{
		name: "composer_routes_list",
		profile: "read",
		description: "The published site's projected routes: what code templates and the static build render.",
		inputSchema: object()
	},
	{
		name: "composer_proposal_create",
		profile: "propose",
		description: "Propose new text for the proposable fields of one Entry, keyed by field key. Nothing is saved to Content; a human reviews it at reviewUrl.",
		inputSchema: object({
			entry: ref$1,
			expected: {
				type: "string",
				minLength: 1,
				maxLength: 2e3
			},
			values: {
				type: "object",
				minProperties: 1,
				maxProperties: 20,
				additionalProperties: {
					type: "string",
					maxLength: 5e4
				}
			},
			summary: {
				type: "string",
				minLength: 1,
				maxLength: 2e3
			}
		}, [
			"entry",
			"expected",
			"values",
			"summary"
		])
	},
	{
		name: "composer_proposal_get",
		profile: "propose",
		description: "A proposal this grant created and its review state: open, stale, expired, applied or undone.",
		inputSchema: object({ proposalId: {
			type: "string",
			pattern: "^[A-Za-z0-9-]{8,80}$"
		} }, ["proposalId"])
	}
].map((tool) => ({
	...tool,
	outputSchema: { type: "object" }
}));
new Map(HOSTED_MCP_TOOLS.map((tool) => [tool.name, z.fromJSONSchema(tool.inputSchema)]));
var RECOVERY = {
	validation: "correct_input",
	too_large: "correct_input",
	not_found: "reread",
	stale_source: "reread",
	access_denied: "reauthorize",
	forbidden_field: "stop",
	unsupported: "stop"
};
/** The `{ ok: false }` envelope for a tool error code. The message never echoes request data. */
function mcpToolFailure(code) {
	return {
		ok: false,
		error: {
			code,
			recovery: RECOVERY[code] ?? "stop",
			message: "Request unavailable. Check the current scope and identities."
		}
	};
}
// src/hosted-authoring/mcp-workspace.ts
var refOf = (modelId, recordId) => ({
	providerId: WORKSPACE_CONTENT_PROVIDER_ID,
	modelId,
	recordId
});
/** Run the real editor against detached records. Only a guarded writer may persist the resulting record delta. */
async function capture(options, auth) {
	const original = await options.workspace.snapshot().catch(() => {
		throw new McpRefusal("configuration_required");
	});
	requireMcp(original.records.length && original.mutationToken, "configuration_required");
	const published = await options.published();
	requireMcp(await options.workspace.current() === original.mutationToken, "stale_source");
	const source = await fingerprint({
		binding: auth.binding,
		token: original.mutationToken,
		release: published?.release ?? null
	});
	let snapshot = structuredClone(original);
	const records = {
		root: "mcp-candidate",
		snapshot: async () => structuredClone(snapshot),
		mutationToken: async () => snapshot.mutationToken,
		async commit(plan, constraints) {
			if (constraints?.expectedMutationToken !== void 0) requireMcp(constraints.expectedMutationToken === snapshot.mutationToken, "stale_source");
			const next = await plan(structuredClone(snapshot));
			snapshot = {
				...snapshot,
				generation: snapshot.generation + 1,
				mutationToken: crypto.randomUUID(),
				records: structuredClone(next.records)
			};
			return next.result;
		}
	};
	const provenance = {
		actor: { id: auth.grant.userId },
		source: "hosted-authoring-mcp"
	};
	const { validateContentField } = options;
	const store = await TransactionalContentStore.fromRecords(records, void 0, provenance, validateContentField && { validateContentField });
	const saved = await store.readAll();
	const editorial = createNativeContentEditorial({
		store,
		provenance,
		readPublished: async () => published ? {
			...published,
			fence: await store.activationFence()
		} : null
	});
	const { policy } = auth;
	const visible = (modelId, recordId) => policy.model(modelId) && policy.entry(refOf(modelId, recordId));
	function values(model, recordId, raw, providerId = WORKSPACE_CONTENT_PROVIDER_ID) {
		const result = [];
		for (const field of model.document.fields) {
			if (!policy.field(model.id, field.id, "read", recordId) || !Object.hasOwn(raw, field.id)) continue;
			const value = raw[field.id];
			if (field.kind === "object" || field.kind === "list") continue;
			if (field.kind === "reference" || field.kind === "reference-list") {
				if (!(Array.isArray(value) ? value : [value]).every((item) => {
					const ref = item;
					return ref?.providerId === providerId && visible(ref.modelId, ref.recordId);
				})) continue;
			}
			if (field.kind === "asset-use") {
				const asset = value?.asset;
				if (!auth.has("mcp:assets") || !asset?.versionId || !policy.asset?.(asset)) continue;
			}
			if (/data:|<\/?[a-z][^>]*>|bearer\s|https?:\/\/[^/\s"]+@/i.test(JSON.stringify(value))) continue;
			result.push([field.id, value]);
		}
		return Object.fromEntries(result);
	}
	function summary(entry, model) {
		const complete = Object.keys(values(model, entry.id, entry.values)).length === Object.keys(entry.values).length && model.document.fields.every((field) => policy.field(model.id, field.id, "read", entry.id)) ? !diagnoseContentEntryCompleteness(model, entry).length : null;
		return {
			modelId: model.id,
			recordId: entry.id,
			generation: entry.generation,
			lifecycle: entry.lifecycle,
			complete
		};
	}
	return {
		source,
		original,
		saved,
		published,
		store,
		editorial,
		visible,
		values,
		summary,
		candidate: () => snapshot
	};
}
// src/hosted-authoring/mcp-tool.ts
var id = z.string().min(1).max(256);
var source = z.string().regex(/^[a-f0-9]{64}$/);
var paging = {
	offset: z.int().min(0).max(1e6).optional(),
	limit: z.int().min(1).max(50).optional()
};
function page(rows, { offset = 0, limit = 25 }) {
	return {
		items: rows.slice(offset, offset + limit),
		nextOffset: offset + limit < rows.length ? offset + limit : null
	};
}
function tool(name, description, schema, execute, config = {}) {
	const scopes = ["mcp:read", ...config.scopes ?? []];
	return {
		descriptor: {
			name: "composer_" + name,
			description,
			inputSchema: z.toJSONSchema(schema),
			annotations: {
				readOnlyHint: !config.writes,
				destructiveHint: !!config.destructive,
				idempotentHint: config.idempotent ?? !config.writes,
				openWorldHint: false
			},
			securitySchemes: (config.anyScope?.map((scope) => [...scopes, scope]) ?? [scopes]).map((permissions) => ({
				type: "oauth2",
				scopes: permissions
			}))
		},
		available: (options, auth) => auth.has(...scopes) && (!config.anyScope || config.anyScope.some((scope) => auth.has(scope))) && (config.enabled?.(options, auth) ?? true),
		async run(args, context) {
			const parsed = schema.safeParse(args);
			requireMcp(parsed.success, "validation");
			return execute(parsed.data, context);
		}
	};
}
// src/hosted-authoring/mcp-assets.ts
var name$1 = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,255}$/);
var ref = z.strictObject({
	providerId: name$1,
	assetId: name$1,
	versionId: name$1
});
var mime = z.enum([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp"
]);
var detail = ref.extend({
	size: z.int().nonnegative(),
	mime,
	folderId: name$1
});
async function list(context, source) {
	await context.read(source);
	return (await context.options.assets.list(source)).map((item) => detail.parse(item)).filter((row) => context.auth.policy.asset?.(row));
}
function matches(a, b) {
	return a.assetId === b.assetId && a.providerId === b.providerId && a.versionId === b.versionId;
}
var assetTools = [
	tool("assets_list", "Permitted exact managed versions. No replacement, trash or promotion.", z.strictObject({
		source,
		...paging
	}), async (input, context) => ({
		source: input.source,
		...page(await list(context, input.source), input)
	}), {
		enabled: (o, auth) => !!o.assets && !!auth.policy.asset,
		scopes: ["mcp:assets"]
	}),
	tool("asset_get", "Inspect a permitted managed version.", z.strictObject({
		source,
		asset: ref
	}), async (input, context) => {
		const asset = (await list(context, input.source)).find((item) => matches(item, input.asset));
		requireMcp(asset, "not_found");
		return {
			source: input.source,
			asset
		};
	}, {
		enabled: (o, auth) => !!o.assets && !!auth.policy.asset,
		scopes: ["mcp:assets"]
	}),
	tool("asset_stage", "Stage one bounded image privately for fifteen minutes. No automatic promotion.", z.strictObject({
		source,
		folderId: name$1,
		mime,
		base64: z.string().min(4).max(196608).regex(/^[A-Za-z0-9+/]+={0,2}$/)
	}), async (input, context) => {
		const assets = context.options.assets;
		await context.read(input.source);
		requireMcp(context.auth.policy.folder?.(input.folderId));
		const raw = atob(input.base64);
		requireMcp(btoa(raw) === input.base64 && raw.length <= assets.maxBytes, "validation");
		const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
		requireMcp(sniffAsset(bytes)?.mimeType === input.mime && await assets.decode(bytes.slice(), 16e6) === input.mime, "validation");
		const expires = Date.now() + 9e5, id = crypto.randomUUID();
		await context.recheck();
		await assets.stage({
			id,
			expires,
			bytes,
			binding: context.auth.binding,
			mime: input.mime,
			folderId: input.folderId
		});
		return {
			id,
			expires,
			state: "private"
		};
	}, {
		enabled: (o, auth) => !!o.assets?.stage && !!o.assets.decode && !!auth.policy.folder,
		scopes: ["mcp:edit", "mcp:assets"],
		writes: true
	}),
	tool("audit_list", "Recent project content operation summaries only.", z.strictObject(paging), async (input, { options }) => {
		const rows = await options.audit.list(options.target);
		const summary = z.object({
			operationId: z.uuid(),
			kind: z.enum(["content", "publish"]),
			recorded: z.int(),
			affected: z.int().nonnegative(),
			digest: source,
			state: z.enum([
				"applying",
				"succeeded",
				"unknown",
				"reconciliation-needed",
				"failed"
			])
		});
		return page(rows.slice(0, 250).map((row) => summary.parse(row)), input);
	}, {
		enabled: (o) => !!o.audit,
		scopes: ["mcp:audit"]
	})
];
// src/hosted-authoring/mcp-content.ts
var name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,255}$/);
var owner = {
	modelId: name,
	recordId: name
};
var existing = {
	...owner,
	generation: z.int().nonnegative()
};
var values = z.record(name, z.union([
	z.string().max(5e4),
	z.number(),
	z.boolean()
]));
var asset = z.strictObject({
	providerId: name,
	assetId: name,
	versionId: z.string().regex(/^[a-f0-9]{64}$/)
});
var label = z.string().max(2e3);
var presentation = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("image"),
		alt: label,
		decorative: z.boolean(),
		caption: label
	}),
	z.strictObject({
		kind: z.literal("link"),
		label
	}),
	z.strictObject({
		kind: z.literal("card"),
		title: label,
		description: label
	}),
	z.strictObject({
		kind: z.literal("download"),
		label,
		showSize: z.boolean(),
		showType: z.boolean()
	})
]);
var operation = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("create-entry"),
		...owner,
		values
	}),
	z.strictObject({
		kind: z.literal("set-fields"),
		...existing,
		values
	}),
	z.strictObject({
		kind: z.literal("clear-field"),
		...existing,
		field: name
	}),
	z.strictObject({
		kind: z.literal("reorder"),
		...existing,
		field: name,
		order: z.array(name).max(250)
	}),
	z.strictObject({
		kind: z.literal("link-reference"),
		...existing,
		field: name,
		target: z.strictObject(owner)
	}),
	z.strictObject({
		kind: z.literal("link-asset"),
		...existing,
		field: name,
		asset,
		presentation: presentation.optional()
	}),
	z.strictObject({
		kind: z.literal("restore-revision"),
		...existing,
		revisionId: id
	}),
	z.strictObject({
		kind: z.literal("trash"),
		...existing
	}),
	z.strictObject({
		kind: z.literal("restore-from-trash"),
		...owner,
		revisionId: id
	}),
	z.strictObject({
		kind: z.literal("unpublish-entry"),
		...existing
	}),
	z.strictObject({
		kind: z.literal("republish-entry"),
		...existing
	})
]);
var bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
function limits(context, ops) {
	const { auth, options } = context;
	requireMcp(ops.length > 0 && ops.length <= Math.min(250, options.maxOperations ?? 250) && bytes(ops) <= Math.min(15e5, options.maxBytes ?? 15e5), "too_large");
	requireMcp(auth.has("mcp:edit") && (ops.length === 1 || auth.has("mcp:bulk")));
	const lifecycle = ops.some((op) => [
		"trash",
		"restore-from-trash",
		"republish-entry",
		"unpublish-entry"
	].includes(op.kind));
	requireMcp(!lifecycle || auth.has("mcp:lifecycle"));
	return lifecycle || ops.length > 1 || ops.some((op) => !["set-fields", "create-entry"].includes(op.kind) || op.kind === "set-fields" && Object.values(op.values).some((v) => typeof v === "string" && !v.trim()));
}
async function prepareContent(context, snapshot, ops, forceReview) {
	const { options, auth } = context;
	const review = limits(context, ops) || forceReview;
	requireMcp(new Set(ops.map((op) => op.recordId)).size === ops.length, "validation");
	const { store, editorial, saved } = snapshot;
	const mutations = [];
	const affected = ops.map((op) => refOf(op.modelId, op.recordId));
	const effects = [];
	for (const [index, op] of ops.entries()) {
		const { modelId, recordId } = op;
		const entry = affected[index];
		const model = saved.models.find((m) => m.id === modelId);
		requireMcp(model && snapshot.visible(modelId, recordId));
		const old = saved.entries.find((e) => e.id === recordId);
		if ("generation" in op) requireMcp(old && old.modelId === modelId && old.generation === op.generation, "stale_source");
		else requireMcp(!old, "stale_source");
		const use = await options.usage?.(entry, snapshot.source);
		if (review && op.kind !== "create-entry") requireMcp(use?.complete && use.paths.every((path) => safePath(path) && auth.policy.path(path)));
		effects.push(use?.paths.filter((p) => safePath(p) && auth.policy.path(p)) ?? []);
		const field = (fieldId) => {
			const definition = model.document.fields.find((f) => f.id === fieldId);
			requireMcp(definition && auth.policy.field(modelId, fieldId, "read", recordId) && auth.policy.field(modelId, fieldId, "edit", recordId), "forbidden_field");
			if (definition.kind === "asset-use") requireMcp(auth.has("mcp:assets") && options.assets && review);
			if (definition.kind === "reference" || definition.kind === "reference-list") requireMcp(options.validatePlacement && review);
			if (old && Object.hasOwn(old.values, fieldId)) requireMcp(Object.hasOwn(snapshot.values(model, recordId, old.values), fieldId));
			return definition;
		};
		if (op.kind === "create-entry" || op.kind === "restore-from-trash") {
			requireMcp(options.validatePlacement && options.createLimits && options.sourceProject);
			const capacity = await options.createLimits();
			requireMcp(saved.entries.filter((e) => e.modelId === modelId).length + ops.filter((o) => o.modelId === modelId && (o.kind === "create-entry" || o.kind === "restore-from-trash")).length <= (model.document.kind === "single" ? 1 : capacity[modelId] ?? 0));
			const record = op.kind === "create-entry" ? createContentEntryRecord(modelId, op.values, { id: recordId }) : restoredEntry(await workspaceProject(store, options.sourceProject), {
				entry,
				revisionId: op.revisionId
			}, await store.listRemovedEntries(modelId), capacity);
			if (op.kind === "create-entry") requireMcp(!(await store.listRemovedEntries(modelId)).some((e) => e.entry.recordId === recordId));
			for (const key of Object.keys(record.values)) field(key);
			requireMcp(!diagnoseContentEntryCompleteness(model, record).length, "validation");
			mutations.push({
				kind: "put-entry",
				record
			});
			continue;
		}
		requireMcp(old, "stale_source");
		if (op.kind === "trash" || op.kind === "unpublish-entry" || op.kind === "republish-entry") {
			requireMcp(options.sourceProject);
			for (const key of Object.keys(old.values)) field(key);
			const site = await workspaceProject(store, options.sourceProject);
			(op.kind === "trash" ? trashableEntry : op.kind === "unpublish-entry" ? unpublishableEntry : republishableEntry)(site, {
				entry,
				expectedGeneration: op.generation
			});
			mutations.push({
				kind: op.kind === "trash" ? "delete-entry" : op.kind === "unpublish-entry" ? "unpublish-entry" : "publish-entry",
				id: recordId
			});
			continue;
		}
		let values = {};
		let clear = [];
		if (op.kind === "set-fields") values = op.values;
		if (op.kind === "clear-field") {
			requireMcp(!field(op.field).required, "validation");
			clear = [op.field];
		}
		if (op.kind === "restore-revision") {
			values = (await editorial.readRevision({
				entry,
				revisionId: op.revisionId
			})).values;
			clear = Object.keys(old.values).filter((key) => !Object.hasOwn(values, key));
		}
		if (op.kind === "link-reference") {
			requireMcp(field(op.field).kind === "reference" && snapshot.visible(op.target.modelId, op.target.recordId) && options.validatePlacement);
			values[op.field] = { ...refOf(op.target.modelId, op.target.recordId) };
		}
		if (op.kind === "link-asset") {
			const prior = op.presentation ?? old.values[op.field];
			requireMcp(field(op.field).kind === "asset-use" && prior && typeof prior === "object" && !Array.isArray(prior) && auth.policy.asset?.(op.asset));
			requireMcp(auth.has("mcp:assets") && options.assets && (await options.assets.list(snapshot.source)).some((r) => r.providerId === op.asset.providerId && r.assetId === op.asset.assetId && r.versionId === op.asset.versionId));
			values[op.field] = {
				...prior,
				asset: op.asset
			};
		}
		if (op.kind === "reorder") {
			const definition = field(op.field);
			const prior = old.values[op.field];
			requireMcp(definition.kind === "reference-list" && definition.ordered && Array.isArray(prior) && prior.length === op.order.length && new Set(op.order).size === prior.length && options.validatePlacement);
			values[op.field] = op.order.map((recordId) => {
				const item = prior.find((row) => row.recordId === recordId);
				requireMcp(item);
				return item;
			});
		}
		const keys = [...Object.keys(values), ...clear];
		requireMcp(keys.length > 0, "validation");
		for (const key of keys) field(key);
		const validation = await editorial.validateFields({
			entry,
			expected: String(saved.mutationToken),
			values,
			clear
		});
		requireMcp(!diagnoseContentEntryCompleteness(model, {
			...old,
			values: validation.values
		}).length, "validation");
		mutations.push({
			kind: "put-entry",
			record: {
				...old,
				updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
				values: validation.values
			}
		});
	}
	const next = await store.transact({
		operations: mutations,
		expectedMutationToken: saved.mutationToken
	});
	await options.validatePlacement?.(next.models, next.entries, affected);
	const versions = options.assets && auth.has("mcp:assets") ? await options.assets.list(snapshot.source) : [];
	for (const entry of affected) {
		const model = next.models.find((m) => m.id === entry.modelId);
		const row = next.entries.find((e) => e.id === entry.recordId);
		if (!row) continue;
		for (const field of model.document.fields) {
			if (field.kind !== "asset-use" || !row.values[field.id]) continue;
			const asset = row.values[field.id].asset;
			requireMcp(asset && auth.policy.asset?.(asset) && versions.some((v) => v.providerId === asset.providerId && v.assetId === asset.assetId && v.versionId === asset.versionId));
		}
	}
	const counts = {
		added: 0,
		changed: 0,
		removed: 0,
		skipped: 0,
		blocked: 0,
		unchanged: 0
	};
	const diff = ops.map(({ modelId, recordId, kind }, index) => {
		const before = saved.entries.find((e) => e.id === recordId), after = next.entries.find((e) => e.id === recordId);
		const model = saved.models.find((m) => m.id === modelId);
		const fields = [.../* @__PURE__ */ new Set([...Object.keys(before?.values ?? {}), ...Object.keys(after?.values ?? {})])].filter((key) => canonicalSerialize(before?.values[key] ?? null) !== canonicalSerialize(after?.values[key] ?? null));
		const change = !before ? "added" : !after ? "removed" : fields.length || before.lifecycle !== after.lifecycle ? "changed" : "unchanged";
		counts[change]++;
		function side(row) {
			if (!row) return null;
			const visible = snapshot.values(model, recordId, row.values);
			const values = fields.filter((f) => Object.hasOwn(row.values, f)).map((f) => {
				requireMcp(Object.hasOwn(visible, f));
				return [f, visible[f]];
			});
			return {
				lifecycle: row.lifecycle,
				values: Object.fromEntries(values)
			};
		}
		return {
			modelId,
			recordId,
			kind,
			change,
			before: side(before),
			after: side(after),
			paths: effects[index]
		};
	});
	const before = new Map(snapshot.original.records.map((r) => [r.id, r.json]));
	const after = snapshot.candidate().records;
	const ids = new Set(after.map((r) => r.id));
	const change = {
		expectedMutationToken: snapshot.original.mutationToken,
		upserts: after.filter((r) => r.json !== before.get(r.id)),
		deletes: [...before.keys()].filter((key) => !ids.has(key))
	};
	for (const record of change.upserts) assertAuthoringRecord(record);
	requireMcp(change.upserts.every((r) => bytes(r.json) <= 19e5) && bytes(change) <= (options.maxBytes ?? 8e6), "too_large");
	return {
		counts,
		diff,
		review,
		change
	};
}
// src/hosted-authoring/mcp-changes.ts
var duration = 9e5;
var enabled$1 = (options) => !!options.ledger;
var writer = (o) => enabled$1(o) && !!o.workspace.commit && !!o.workspace.receipt;
var uuid = z.uuid();
var planId = {
	operationId: uuid,
	digest: source
};
var applySchema = z.strictObject({
	...planId,
	idempotencyKey: id
});
var stage = {
	batchId: uuid,
	parts: z.int().min(1).max(250)
};
var part = z.strictObject({
	...stage,
	source,
	index: z.int().min(0).max(249),
	operations: z.array(operation).min(1).max(25)
});
var proposalId = z.string().regex(/^stage-[a-f0-9]{64}$/);
var select = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("operations"),
		operations: z.array(operation).min(1).max(250)
	}),
	z.strictObject({
		kind: z.literal("batch"),
		...stage,
		fingerprint: source
	}),
	z.strictObject({
		kind: z.literal("proposal"),
		proposalId,
		digest: source
	})
]);
async function batchKey(context, batchId) {
	return "batch-" + await fingerprint([context.auth.binding, batchId]);
}
async function proposal(context, id) {
	const record = (await context.options.ledger.read(id))?.value;
	requireMcp(record && record.owner === context.auth.binding && record.actorId === context.auth.grant.userId && record.proposal.id === id, "not_found");
	const p = record.proposal;
	requireMcp(Date.parse(p.expiresAt) > Date.now(), "expired");
	return p;
}
async function planDigest(plan) {
	return fingerprint({
		actor: plan.actor,
		grantId: plan.grantId,
		clientId: plan.clientId,
		target: plan.target,
		scopes: plan.scopes,
		policy: plan.policy,
		kind: plan.kind,
		source: plan.source,
		destination: plan.destination,
		binding: plan.binding,
		candidate: plan.candidate,
		counts: plan.counts,
		diff: plan.diff,
		expires: plan.expires,
		id: plan.id
	});
}
async function createPlan(context, data, review) {
	const { options, auth } = context;
	requireMcp(!review || options.reviewOrigin === options.target.issuer && options.reviewerAllowed, "configuration_required");
	const plan = {
		...data,
		target: options.target,
		id: crypto.randomUUID(),
		actor: auth.grant.userId,
		clientId: auth.grant.clientId,
		grantId: auth.grant.grantId,
		policy: auth.policy.revision,
		scopes: auth.scopes,
		binding: auth.binding,
		expires: Date.now() + duration,
		state: review ? "pending" : "ready",
		digest: ""
	};
	plan.digest = await planDigest(plan);
	requireMcp(bytes(plan) <= 189e4 && plan.diff.every((row) => bytes(row) < 9e4), "too_large");
	await context.recheck();
	requireMcp(await options.ledger.write(plan.id, null, plan, plan.expires), "conflict");
	return describePlan(plan, {});
}
function describePlan(plan, paging) {
	const { id: operationId, source, destination, counts, digest, expires, kind, state, outcome } = plan;
	const status = expires <= Date.now() && [
		"pending",
		"ready",
		"approved"
	].includes(state) ? "expired" : state;
	const diff = page(plan.diff, paging);
	while (bytes(diff.items) > 9e4 && diff.items.length > 1) {
		diff.items.pop();
		diff.nextOffset = (paging.offset ?? 0) + diff.items.length;
	}
	const warnings = kind === "publish" ? ["This replaces the entire CMS projection."] : [];
	if (plan.diff.some((row) => row && typeof row === "object" && Object.hasOwn(row, "superseded"))) warnings.push("This publication discards pending changes in the destination.");
	return {
		operationId,
		kind,
		state: status,
		counts,
		digest,
		expires,
		source,
		destination,
		outcome,
		diff,
		warnings
	};
}
async function loadPlan(context, id, digest) {
	const row = await context.options.ledger.read(id);
	const plan = row?.value;
	requireMcp(row && plan?.id === id && plan.binding === context.auth.binding && (!digest || digest === plan.digest), "not_found");
	requireMcp(await planDigest(plan) === plan.digest, "stale_source");
	return {
		plan,
		version: row.version
	};
}
async function recheckReview(context, plan) {
	const verify = context.options.reviewerAllowed;
	if (plan.reviewer) requireMcp(verify && await verify(plan.reviewer, structuredClone(plan)));
	await context.recheck();
	requireMcp(plan.expires > Date.now(), "expired");
}
function audit(plan, state, outcome) {
	const affected = [
		"added",
		"removed",
		"changed"
	].reduce((sum, key) => sum + (plan.counts[key] ?? 0), 0);
	return {
		recorded: Date.now(),
		actor: plan.actor,
		reviewer: plan.reviewer ?? null,
		scopes: plan.scopes,
		source: plan.source,
		digest: plan.digest,
		affected,
		state,
		outcome
	};
}
async function claimPlan(context, plan, version, idempotencyKey) {
	const ledger = context.options.ledger;
	const key = await fingerprint([
		plan.target,
		plan.actor,
		idempotencyKey
	]);
	requireMcp(plan.expires > Date.now() && (plan.state === "ready" || plan.state === "approved" && plan.reviewer), "review_required");
	await recheckReview(context, plan);
	const claiming = {
		...plan,
		key,
		state: "applying",
		audit: audit(plan, "applying", null)
	};
	requireMcp(await ledger.write(plan.id, version, claiming, plan.expires, key), "conflict");
	return loadPlan(context, plan.id, plan.digest);
}
async function finish(context, plan, version, state, outcome) {
	const result = {
		...plan,
		state,
		outcome,
		audit: audit(plan, state, outcome)
	};
	if (!await context.options.ledger.write(plan.id, version, result, plan.expires)) return describePlan((await loadPlan(context, plan.id)).plan, {});
	return describePlan(result, {});
}
async function contentOutcome(context, plan) {
	if (plan.kind !== "content" || !plan.key || plan.state !== "applying" && plan.state !== "unknown") return;
	requireMcp(context.auth.has("mcp:edit") && plan.destination === context.options.target.workspaceId);
	const receipt = await context.options.workspace.receipt?.(plan.id).catch(() => null);
	if (receipt === plan.digest) return {
		state: "succeeded",
		outcome: "saved"
	};
	if (plan.state === "applying" && (receipt != null || plan.expires <= Date.now())) return {
		state: "unknown",
		outcome: "check_receipt"
	};
}
async function applyContent(input, context) {
	const { options } = context;
	const { plan, version } = await loadPlan(context, input.operationId, input.digest);
	requireMcp(plan.kind === "content");
	if (plan.key) {
		requireMcp(plan.key === await fingerprint([
			plan.target,
			plan.actor,
			input.idempotencyKey
		]), "key_reuse");
		const result = await contentOutcome(context, plan);
		if (!result) return describePlan(plan, {});
		await context.recheck();
		return finish(context, plan, version, result.state, result.outcome);
	}
	const { ops, forceReview } = plan.candidate;
	const prepared = await prepareContent(context, await context.read(plan.source), ops, forceReview);
	requireMcp(await fingerprint(prepared.diff) === await fingerprint(plan.diff), "stale_source");
	requireMcp(!prepared.review || plan.state === "approved", "review_required");
	const claim = await claimPlan(context, plan, version, input.idempotencyKey);
	try {
		await options.workspace.commit(prepared.change, {
			id: plan.id,
			digest: plan.digest
		}, async () => {
			await recheckReview(context, plan);
		});
	} catch (error) {
		if (error instanceof HostedAuthoringError && error.code === "conflict") return finish(context, claim.plan, claim.version, "failed", "stale_source");
		if (await options.workspace.receipt(plan.id) !== plan.digest) return finish(context, claim.plan, claim.version, "unknown", "check_receipt");
	}
	return finish(context, claim.plan, claim.version, "succeeded", "saved");
}
var changeTools = [
	tool("proposal_create", "Prepare a private text proposal for review. No draft is saved.", z.strictObject({
		source,
		modelId: id,
		recordId: id,
		values: z.record(id, z.string().max(5e4)),
		summary: z.string().min(1).max(1e3),
		idempotencyKey: id
	}), async (input, context) => {
		const { auth, options } = context;
		const snapshot = await context.read(input.source);
		const { modelId, recordId, values, summary } = input;
		requireMcp(snapshot.visible(modelId, recordId));
		const entry = refOf(modelId, recordId);
		const model = snapshot.saved.models.find((m) => m.id === modelId);
		requireMcp(model);
		const fieldIds = model.document.fields.filter((f) => [
			"text",
			"markdown",
			"long-text"
		].includes(f.kind) && auth.policy.field(modelId, f.id, "read", recordId) && auth.policy.field(modelId, f.id, "propose", recordId)).map((f) => f.id);
		const result = await createContentAiStager({
			owner: auth.binding,
			providerLabel: "hosted-authoring-mcp",
			actor: { id: auth.grant.userId },
			boundary: () => snapshot.editorial,
			validationIdentity: async () => input.source,
			proposer: null,
			canApply: false,
			createId: () => crypto.randomUUID(),
			contentFields: [{
				providerId: entry.providerId,
				modelId,
				fieldIds
			}],
			ttlMs: duration,
			store: {
				async create(record) {
					requireMcp(await options.ledger.write(record.proposal.id, null, record, Date.parse(record.proposal.expiresAt)), "conflict");
				},
				async read(id) {
					return (await options.ledger.read(id))?.value ?? null;
				}
			}
		}).stage({
			entry,
			expected: String(snapshot.saved.mutationToken),
			values,
			summary,
			preparationKey: input.idempotencyKey
		}, { beforePersist: context.recheck });
		requireMcp(result.status === "proposed" && result.proposal.validationPolicy === input.source, "validation");
		return {
			proposalId: result.proposal.id,
			digest: result.proposal.candidateDigest,
			expires: result.proposal.expiresAt
		};
	}, {
		enabled: enabled$1,
		writes: true,
		scopes: ["mcp:propose"],
		idempotent: true
	}),
	tool("proposal_get", "Read the status of this grant's private proposal.", z.strictObject({ proposalId }), async (input, context) => {
		const p = await proposal(context, input.proposalId);
		return {
			proposalId: p.id,
			digest: p.candidateDigest,
			expires: p.expiresAt,
			state: p.validationPolicy === (await context.read()).source ? "open" : "stale"
		};
	}, {
		enabled: enabled$1,
		scopes: ["mcp:propose"]
	}),
	tool("bulk_stage", "Stage one immutable ordered part of a private content plan.", part, async (input, context) => {
		const { options } = context;
		await context.read(input.source);
		const key = await batchKey(context, input.batchId);
		const prior = await options.ledger.read(key);
		const batch = prior ? prior.value : {
			source: input.source,
			parts: input.parts,
			expires: Date.now() + duration,
			chunks: []
		};
		requireMcp(batch.expires > Date.now() && batch.source === input.source && batch.parts === input.parts && input.index <= batch.chunks.length && input.index < batch.parts, "stale_source");
		const previous = batch.chunks[input.index];
		if (previous) requireMcp(await fingerprint(previous) === await fingerprint(input.operations), "conflict");
		else {
			batch.chunks.push(input.operations);
			limits(context, batch.chunks.flat());
			await context.recheck();
			requireMcp(await options.ledger.write(key, prior?.version ?? null, batch, batch.expires), "conflict");
		}
		return {
			index: input.index,
			partFingerprint: await fingerprint(input.operations),
			fingerprint: await fingerprint(batch),
			expires: batch.expires,
			complete: batch.chunks.length === batch.parts
		};
	}, {
		enabled: writer,
		writes: true,
		scopes: ["mcp:edit", "mcp:bulk"],
		idempotent: true
	}),
	tool("content_plan", "Validate one atomic saved-content plan, without publishing.", z.strictObject({
		source,
		selection: select
	}), async ({ source, selection }, context) => {
		const snapshot = await context.read(source);
		let ops;
		if (selection.kind === "batch") {
			requireMcp(context.auth.has("mcp:bulk"));
			const batch = (await context.options.ledger.read(await batchKey(context, selection.batchId)))?.value;
			requireMcp(batch && batch.expires > Date.now() && batch.source === source && batch.parts === selection.parts && batch.chunks.length === batch.parts && await fingerprint(batch) === selection.fingerprint, "stale_source");
			ops = batch.chunks.flat();
		} else if (selection.kind === "proposal") {
			requireMcp(context.auth.has("mcp:propose"));
			const p = await proposal(context, selection.proposalId);
			requireMcp(p.candidateDigest === selection.digest && p.validationPolicy === source && p.expected === String(snapshot.saved.mutationToken), "stale_source");
			const old = snapshot.saved.entries.find((e) => e.id === p.entry.recordId && e.modelId === p.entry.modelId);
			requireMcp(old);
			ops = [{
				kind: "set-fields",
				modelId: old.modelId,
				recordId: old.id,
				generation: old.generation,
				values: p.values
			}];
		} else ops = selection.operations;
		const forceReview = selection.kind !== "operations";
		const { counts, diff, review } = await prepareContent(context, snapshot, ops, forceReview);
		return createPlan(context, {
			kind: "content",
			source,
			destination: context.options.target.workspaceId,
			counts,
			diff,
			candidate: {
				ops,
				forceReview
			}
		}, review);
	}, {
		enabled: writer,
		writes: true,
		scopes: ["mcp:edit"]
	}),
	tool("content_apply", "Save the exact validated plan once. Never publishes.", applySchema, applyContent, {
		enabled: writer,
		writes: true,
		scopes: ["mcp:edit"],
		destructive: true,
		idempotent: true
	}),
	tool("operation_get", "Read a private operation status and one page of its exact diff.", z.strictObject({
		operationId: uuid,
		...paging
	}), async (input, context) => {
		const { plan } = await loadPlan(context, input.operationId);
		return describePlan({
			...plan,
			...await contentOutcome(context, plan)
		}, input);
	}, {
		enabled: enabled$1,
		anyScope: ["mcp:edit", "mcp:publish"]
	}),
	tool("review_request", "Return a private link. Only the signed-in reviewer can approve.", z.strictObject(planId), async (input, context) => {
		const { plan } = await loadPlan(context, input.operationId, input.digest);
		requireMcp(plan.state === "pending" && plan.expires > Date.now(), "expired");
		const origin = new URL(context.options.reviewOrigin);
		requireMcp(origin.origin === context.options.reviewOrigin && origin.origin === plan.target.issuer);
		return {
			operationId: plan.id,
			expires: plan.expires,
			reviewUrl: origin.origin + "/projects/" + encodeURIComponent(plan.target.projectId) + "/mcp/reviews/" + plan.id
		};
	}, {
		enabled: (o) => enabled$1(o) && o.reviewOrigin === o.target.issuer && !!o.reviewerAllowed,
		anyScope: ["mcp:edit", "mcp:publish"]
	})
];
// src/hosted-authoring/mcp-publish.ts
var enabled = (o) => !!o.publish && o.reviewOrigin === o.target.issuer && !!o.reviewerAllowed && !!o.ledger && !!o.workspace.commit && !!o.workspace.receipt;
var storageOf = async (publisher) => typeof publisher.storage === "function" ? publisher.storage() : publisher.storage;
async function prepare(context, source, storage) {
	const snapshot = await context.read(source);
	const publisher = context.options.publish;
	const input = await publisher.source(async (domain) => {
		requireMcp(domain === "content");
		return structuredClone(snapshot.original.records);
	});
	const provider = await hostedProviderFromContentRecords(snapshot.original.records, publisher.providerId);
	requireMcp(await fingerprint(input.providers) === await fingerprint([provider]), "stale_source");
	const head = await storage.readHead();
	const promoted = promoteNewDrafts(input, head);
	const plan = await planComposerPublish(promoted.source, {
		...publisher,
		storage
	});
	requireMcp(plan.target.headVersion === head.version, "stale_source");
	const { policy } = context.auth;
	const versions = context.auth.has("mcp:assets") && context.options.assets ? await context.options.assets.list(source) : [];
	for (const pending of head.state.lifecycleChanges ?? []) requireMcp(pending.entry.providerId === publisher.providerId && snapshot.visible(pending.entry.modelId, pending.entry.recordId));
	for (const group of [
		...head.baselineProviders,
		...head.state.providers,
		...promoted.source.providers
	]) {
		requireMcp(group.providerId === publisher.providerId && group.models.every((m) => policy.model(m.id)));
		for (const row of group.entries) {
			requireMcp(snapshot.visible(row.modelId, row.id));
			const model = group.models.find((m) => m.id === row.modelId);
			const visible = snapshot.values(model, row.id, row.values, group.providerId);
			requireMcp(Object.keys(row.values).every((key) => Object.hasOwn(visible, key)));
			for (const field of model.document.fields) {
				if (field.kind !== "asset-use" || !row.values[field.id]) continue;
				const asset = row.values[field.id].asset;
				requireMcp(asset && versions.some((v) => v.providerId === asset.providerId && v.assetId === asset.assetId && v.versionId === asset.versionId));
			}
			if (group === promoted.source.providers[0] && row.lifecycle === "published") requireMcp(!diagnoseContentEntryCompleteness(model, row).length, "validation");
		}
	}
	async function validatePublication() {
		if (!context.options.validateContentField) return;
		for (const row of promoted.source.providers[0].entries) {
			if (row.lifecycle !== "published") continue;
			const local = snapshot.saved.entries.find((e) => e.id === row.id && e.modelId === row.modelId);
			const model = snapshot.saved.models.find((m) => m.id === row.modelId);
			requireMcp(local && model, "stale_source");
			requireMcp(!(await snapshot.store.validateEntryValues({
				...local,
				lifecycle: "published"
			}, model, void 0, "publish")).length, "validation");
		}
	}
	await validatePublication();
	const promotions = await Promise.all(promoted.promoted.map(async (id) => {
		const entry = snapshot.saved.entries.find((row) => row.id === id);
		return {
			id,
			modelId: entry.modelId,
			generation: entry.generation,
			digest: await fingerprint(contentEntryDigest(entry))
		};
	}));
	const diff = [];
	for (const change of plan.entries) {
		const uses = await context.options.usage?.(refOf(change.entry.modelId, change.entry.recordId), source);
		requireMcp(uses?.complete && uses.paths.every((p) => safePath(p) && policy.path(p)));
		const values = (rows) => {
			const row = rows.find((r) => r.id === change.entry.recordId && r.modelId === change.entry.modelId);
			return row ? {
				lifecycle: row.lifecycle,
				values: Object.fromEntries(change.fields.filter((key) => Object.hasOwn(row.values, key)).map((key) => [key, row.values[key]]))
			} : null;
		};
		diff.push({
			...change,
			paths: uses.paths,
			before: values(head.baselineProviders[0]?.entries ?? []),
			after: values(promoted.source.providers[0].entries)
		});
	}
	if (plan.supersededStoreDrafts?.length) {
		diff.push({ superseded: plan.supersededStoreDrafts });
		const working = head.state.providers[0]?.entries ?? [];
		const baseline = head.baselineProviders[0]?.entries ?? [];
		for (const id of new Set([...working, ...baseline].map((row) => row.id))) {
			const old = working.find((row) => row.id === id);
			const prior = baseline.find((row) => row.id === id);
			if (await fingerprint(old?.values ?? null) === await fingerprint(prior?.values ?? null) && old?.lifecycle === prior?.lifecycle) continue;
			const modelId = (old ?? prior).modelId;
			const uses = await context.options.usage?.(refOf(modelId, id), source);
			requireMcp(uses?.complete && uses.paths.every((p) => safePath(p) && policy.path(p)));
			const replacement = promoted.source.providers[0].entries.find((row) => row.id === id);
			const side = (row) => row ? {
				values: row.values,
				lifecycle: row.lifecycle
			} : null;
			diff.push({
				kind: "supersede",
				modelId,
				recordId: id,
				paths: uses.paths,
				before: side(old),
				after: side(replacement)
			});
		}
	}
	diff.push({
		models: plan.models,
		target: plan.target,
		next: plan.next
	});
	requireMcp(!/data:|<\/?[a-z][^>]*>|bearer\s|https?:\/\/[^/\s"]+@/i.test(JSON.stringify(diff)));
	return {
		candidate: {
			plan,
			promotions
		},
		diff,
		input: promoted.source,
		token: snapshot.original.mutationToken,
		validatePublication
	};
}
async function publicationCurrent(context, plan) {
	const publisher = context.options.publish;
	if (!publisher || publisher.destination !== plan.destination) return false;
	const prepared = await prepare(context, plan.source, await storageOf(publisher));
	return await fingerprint(prepared.candidate) === await fingerprint(plan.candidate) && await fingerprint(prepared.diff) === await fingerprint(plan.diff);
}
/** CMS publication and editor bookkeeping are different commits. A retry here never calls the publisher. */
async function reconcile(context, storage, plan, version) {
	const { options, recheck } = context;
	const { plan: publication, promotions } = plan.candidate;
	const digest = publication.digest;
	const receipt = await storage.readReceipt(COMPOSER_PUBLISH_ACTOR, digest);
	if (!receipt || receipt.fingerprint !== digest || receipt.result.publishedBy !== plan.actor) return finish(context, plan, version, "unknown", "check_publisher_receipt");
	try {
		await recheck();
		await options.publish.record({
			actorId: receipt.result.publishedBy,
			digest
		});
		if (promotions.length && await options.workspace.receipt(plan.id) !== plan.digest) {
			const snapshot = await context.read();
			const current = await storage.readHead();
			requireMcp(current.state.integrationFence === receipt.result.state.integrationFence && current.state.baseline.contentDigest === receipt.result.state.baseline.contentDigest);
			for (const prior of promotions) {
				const row = snapshot.saved.entries.find((entry) => entry.id === prior.id && entry.modelId === prior.modelId);
				requireMcp(row && row.lifecycle === "draft" && row.generation === prior.generation && await fingerprint(contentEntryDigest(row)) === prior.digest);
			}
			await markWorkspaceEntriesPublished(snapshot.store, promotions.map((p) => p.id), 1);
			const before = new Map(snapshot.original.records.map((row) => [row.id, row.json]));
			const upserts = snapshot.candidate().records.filter((row) => before.get(row.id) !== row.json);
			requireMcp(upserts.length);
			await options.workspace.commit({
				expectedMutationToken: snapshot.original.mutationToken,
				upserts,
				deletes: []
			}, {
				id: plan.id,
				digest: plan.digest
			}, recheck);
		}
	} catch {
		return finish(context, plan, version, "reconciliation-needed", "applied-to-CMS");
	}
	return finish(context, plan, version, "succeeded", "applied-to-CMS");
}
var publishTools = [tool("publish_plan", "Review all pending changes to the entire CMS projection.", z.strictObject({ source }), async ({ source }, context) => {
	const publisher = context.options.publish;
	const { candidate, diff } = await prepare(context, source, await storageOf(publisher));
	if (candidate.plan.upToDate) return {
		state: "up-to-date",
		counts: candidate.plan.counts
	};
	return createPlan(context, {
		source,
		kind: "publish",
		destination: publisher.destination,
		diff,
		candidate,
		counts: candidate.plan.counts
	}, true);
}, {
	enabled,
	scopes: ["mcp:publish"],
	writes: true
}), tool("publish_apply", "Apply one independently reviewed whole CMS publication. Build and deployment require separate evidence.", applySchema, async (input, context) => {
	const publisher = context.options.publish;
	const { plan, version } = await loadPlan(context, input.operationId, input.digest);
	requireMcp(plan.kind === "publish" && plan.destination === publisher.destination && plan.reviewer);
	const storage = await storageOf(publisher);
	if (plan.key) {
		requireMcp(plan.key === await fingerprint([
			plan.target,
			plan.actor,
			input.idempotencyKey
		]), "key_reuse");
		if (plan.state === "succeeded" || plan.state === "failed") return describePlan(plan, {});
		return reconcile(context, storage, plan, version);
	}
	const prepared = await prepare(context, plan.source, storage);
	requireMcp(await fingerprint(prepared.candidate) === await fingerprint(plan.candidate) && await fingerprint(prepared.diff) === await fingerprint(plan.diff), "stale_source");
	const claim = await claimPlan(context, plan, version, input.idempotencyKey);
	let refusedByPolicy = false;
	const guarded = {
		readHead: () => storage.readHead(),
		readReceipt: (actor, key) => storage.readReceipt(actor, key),
		readSnapshot: (id) => storage.readSnapshot(id),
		readPublication: (id) => storage.readPublication(id),
		readRevision: (id) => storage.readRevision(id),
		listRevisions: (entry, page) => storage.listRevisions(entry, page),
		async commit(change) {
			try {
				await prepared.validatePublication();
			} catch (error) {
				refusedByPolicy = true;
				throw error;
			}
			requireMcp(await context.options.workspace.current() === prepared.token, "stale_source");
			await recheckReview(context, plan);
			return storage.commit(change);
		}
	};
	try {
		await applyComposerPublish(prepared.input, prepared.candidate.plan.digest, {
			...publisher,
			storage: guarded,
			source: "hosted-authoring-mcp",
			actorId: plan.actor
		});
	} catch (error) {
		if (refusedByPolicy) return finish(context, claim.plan, claim.version, "failed", "validation");
		if (error instanceof HostedContentError && error.code === "baseline-conflict") return finish(context, claim.plan, claim.version, "failed", "stale_source");
	}
	return reconcile(context, storage, claim.plan, claim.version);
}, {
	enabled,
	scopes: ["mcp:publish"],
	writes: true,
	destructive: true,
	idempotent: true
})];
// src/hosted-authoring/mcp.ts
var perspective = z.enum(["saved", "published"]);
var entry = {
	modelId: id,
	recordId: id
};
var tools = [
	...changeTools,
	...publishTools,
	...assetTools,
	tool("guide", "Start here. Read current source, permissions and review requirements.", z.strictObject({}), async (_, { options, auth, read }) => ({
		source: (await read()).source,
		scopes: auth.scopes,
		perspectives: ["saved", "published"],
		tools: tools.filter((t) => t.available(options, auth)).map((t) => t.descriptor.name),
		missingScopes: AUTHORING_SCOPES.filter((s) => !auth.has(s)),
		limitations: [
			"No asset replacement, trash or promotion.",
			...!options.publish ? ["Publication is unavailable."] : [],
			...!options.assets?.decode || !options.assets.stage ? ["Private uploads are unavailable."] : []
		],
		review: "Use the signed-in project console for approval. Manage app permissions in Connected apps. Account and team settings are unavailable through MCP."
	})),
	tool("workspace_status", "Status of visible saved records and the latest publication evidence.", z.strictObject({}), async (_, { read }) => {
		const { saved, published, source, visible, values } = await read();
		const counts = {
			draft: 0,
			unchanged: 0,
			lifecycle: 0
		};
		for (const row of saved.entries) {
			if (!visible(row.modelId, row.id)) continue;
			const previous = published?.entries.find((item) => item.modelId === row.modelId && item.id === row.id);
			const model = saved.models.find((item) => item.id === row.modelId);
			if (previous && previous.lifecycle !== row.lifecycle) counts.lifecycle++;
			else if (previous && canonicalSerialize(values(model, row.id, row.values)) === canonicalSerialize(values(model, row.id, previous.values))) counts.unchanged++;
			else counts.draft++;
		}
		for (const previous of published?.entries ?? []) if (visible(previous.modelId, previous.id) && !saved.entries.some((row) => row.id === previous.id && row.modelId === previous.modelId)) counts.lifecycle++;
		return {
			source,
			counts,
			coverage: "visible",
			active: published?.active ?? false,
			integration: published?.integration ?? "unknown",
			lastVerifiedAt: published?.lastVerifiedAt ?? null
		};
	}),
	tool("models_list", "Visible models and fields by perspective.", z.strictObject({
		source,
		perspective,
		...paging
	}), async (input, { auth, read, options }) => {
		const models = (await read(input.source))[input.perspective]?.models ?? [];
		return {
			source: input.source,
			perspective: input.perspective,
			...page(models.filter((m) => auth.policy.model(m.id)).map((model) => ({
				modelId: model.id,
				name: model.document.name,
				fields: model.document.fields.filter((f) => auth.policy.field(model.id, f.id, "read")).map((f) => ({
					id: f.id,
					label: f.label,
					kind: f.kind,
					required: f.required,
					editable: input.perspective === "saved" && auth.has("mcp:edit") && !!options.ledger && !!options.workspace.commit && !!options.workspace.receipt && (f.kind !== "asset-use" || !!options.assets && auth.has("mcp:assets")) && !["list", "object"].includes(f.kind) && auth.policy.field(model.id, f.id, "edit")
				}))
			})), input)
		};
	}),
	tool("entries_list", "Visible entries of a model at a fixed source.", z.strictObject({
		source,
		perspective,
		modelId: id,
		...paging
	}), async (input, { read, auth }) => {
		const snapshot = await read(input.source);
		const data = snapshot[input.perspective];
		const model = data?.models.find((m) => m.id === input.modelId);
		requireMcp(data && model && auth.policy.model(model.id), "not_found");
		return {
			source: input.source,
			perspective: input.perspective,
			...page(data.entries.filter((row) => row.modelId === model.id && snapshot.visible(model.id, row.id)).map((row) => snapshot.summary(row, model)), input)
		};
	}),
	tool("entry_get", "Visible values and generation at a fixed source.", z.strictObject({
		source,
		perspective,
		...entry
	}), async (input, { read }) => {
		const snapshot = await read(input.source);
		const data = snapshot[input.perspective];
		const model = data?.models.find((m) => m.id === input.modelId);
		const row = data?.entries.find((item) => item.modelId === input.modelId && item.id === input.recordId);
		requireMcp(row && model && snapshot.visible(model.id, row.id), "not_found");
		return {
			source: input.source,
			perspective: input.perspective,
			...snapshot.summary(row, model),
			values: snapshot.values(model, row.id, row.values)
		};
	}),
	tool("entry_history", "List revisions, read one or compare two saved revisions.", z.strictObject({
		source,
		...entry,
		query: z.discriminatedUnion("kind", [
			z.strictObject({
				kind: z.literal("list"),
				cursor: id.optional(),
				limit: paging.limit
			}),
			z.strictObject({
				kind: z.literal("read"),
				revisionId: id
			}),
			z.strictObject({
				kind: z.literal("diff"),
				from: id,
				to: id
			})
		])
	}), async ({ modelId, recordId, source, query }, { read }) => {
		const snapshot = await read(source);
		const model = snapshot.saved.models.find((m) => m.id === modelId);
		requireMcp(model && snapshot.visible(modelId, recordId), "not_found");
		const entry = refOf(modelId, recordId);
		if (query.kind === "list") {
			const result = await snapshot.editorial.listRevisions({
				entry,
				cursor: query.cursor,
				limit: query.limit ?? 25
			});
			return {
				source,
				revisions: result.revisions.map(({ id, createdAt }) => ({
					id,
					createdAt
				})),
				nextCursor: result.nextCursor
			};
		}
		const values = async (revisionId) => snapshot.values(model, recordId, (await snapshot.editorial.readRevision({
			entry,
			revisionId
		})).values);
		if (query.kind === "read") return {
			source,
			revisionId: query.revisionId,
			values: await values(query.revisionId)
		};
		const before = await values(query.from), after = await values(query.to);
		return {
			source,
			changes: [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((field) => ({
				field,
				before: before[field],
				after: after[field]
			}))
		};
	}),
	tool("routes_list", "Visible routes for this source.", z.strictObject({
		source,
		perspective,
		...paging
	}), async (input, { read, options, auth }) => {
		await read(input.source);
		return {
			source: input.source,
			perspective: input.perspective,
			...page((await options.routes(input.perspective, input.source)).filter((p) => safePath(p) && auth.policy.path(p)), input)
		};
	}, { enabled: (options) => !!options.routes }),
	tool("usage_get", "Visible saved uses. Partial coverage cannot prove removal is safe.", z.strictObject({
		source,
		...entry,
		...paging
	}), async (input, { read, options, auth }) => {
		const snapshot = await read(input.source);
		requireMcp(snapshot.visible(input.modelId, input.recordId) && snapshot.saved.entries.some((e) => e.modelId === input.modelId && e.id === input.recordId), "not_found");
		const uses = await options.usage?.(refOf(input.modelId, input.recordId), input.source);
		const paths = uses?.paths.filter((p) => safePath(p) && auth.policy.path(p)) ?? [];
		return {
			source: input.source,
			coverage: !uses ? "unknown" : uses.complete && paths.length === uses.paths.length ? "complete" : "partial",
			...page(paths, input)
		};
	}),
	tool("preview", "Short-lived render diagnostics for one saved route.", z.strictObject({
		source,
		path: id
	}), async ({ source, path }, { read, auth, options }) => {
		await read(source);
		requireMcp(safePath(path) && auth.policy.path(path), "not_found");
		const result = await options.preview(path, source);
		const now = Date.now();
		requireMcp(result.source === source && result.expiresAt > now && result.expiresAt <= now + 9e5, "stale_source");
		return {
			source,
			expiresAt: result.expiresAt,
			issues: result.issues.slice(0, 25).map((i) => [
				"missing-entry",
				"missing-asset",
				"missing-field",
				"invalid-route",
				"incomplete"
			].includes(i) ? i : "render-error")
		};
	}, { enabled: (options) => !!options.preview })
];
function createHostedAuthoringMcpSession(options) {
	let binding;
	async function current() {
		const auth = await access(options);
		binding ??= auth.binding;
		requireMcp(binding === auth.binding);
		return auth;
	}
	return {
		async list() {
			try {
				const auth = await current();
				return { tools: tools.filter((t) => t.available(options, auth)).map((t) => structuredClone(t.descriptor)) };
			} catch {
				return null;
			}
		},
		async call(name, args) {
			try {
				const auth = await current();
				const selected = tools.find((t) => t.descriptor.name === name);
				requireMcp(selected?.available(options, auth) && selected);
				const result = await selected.run(args, {
					options,
					auth,
					recheck: async () => {
						await current();
					},
					async read(expected) {
						const snapshot = await capture(options, auth);
						requireMcp(expected === void 0 || snapshot.source === expected, "stale_source");
						return snapshot;
					}
				});
				await current();
				const envelope = {
					ok: true,
					data: result
				};
				const text = JSON.stringify(envelope);
				requireMcp(new TextEncoder().encode(JSON.stringify([text, envelope])).length <= 261120, "too_large");
				return JSON.parse(text);
			} catch (error) {
				if (error instanceof McpRefusal && error.message === "configuration_required") return {
					ok: false,
					error: {
						code: error.message,
						recovery: "stop",
						message: "Ask the workspace operator to verify initialization and schema."
					}
				};
				return mcpToolFailure(error instanceof McpRefusal ? error.message : error instanceof EditorialError && error.code === "not-found" ? "not_found" : "unsupported");
			}
		}
	};
}
/** A host resolves the app token against the registered issuer for every check, including at commit. */
function createHostedAuthoringMcpHandler(host) {
	const { issuer, resource } = host.target;
	const url = new URL(resource);
	if (url.origin !== issuer || url.pathname === "/mcp" || url.pathname === "/" || resource !== issuer + url.pathname) throw new TypeError("Use a distinct authoring resource on the issuer origin.");
	const challenge = "Bearer resource_metadata=\"" + issuer + "/.well-known/oauth-protected-resource" + url.pathname + "\"";
	return async (request) => {
		if (new URL(request.url).origin + new URL(request.url).pathname !== resource) return new Response(null, { status: 404 });
		const header = request.headers.get("authorization");
		const resolve = () => header && /^Bearer (?!zcb_)\S+$/.test(header) ? host.resolve(new Request(resource, { headers: { authorization: header } })) : Promise.resolve(null);
		let denied;
		const response = await createStreamableHttpMcpHandler({
			allowedOrigins: host.allowedOrigins,
			authoring: true,
			challenge,
			async authenticate() {
				const grant = await resolve();
				if (grant instanceof Response) {
					denied = grant;
					return null;
				}
				if (!grant) return null;
				const options = {
					...host,
					authorize: async () => grant
				};
				try {
					await access(options);
				} catch {
					denied = Response.json({ error: "insufficient_scope" }, {
						status: 403,
						headers: {
							"cache-control": "no-store",
							"www-authenticate": challenge + ", error=\"insufficient_scope\""
						}
					});
					return null;
				}
				return createHostedAuthoringMcpSession({
					...options,
					authorize: async () => {
						const current = await resolve();
						return current instanceof Response || current?.grantId !== grant.grantId || current?.userId !== grant.userId || current.clientId !== grant.clientId ? null : current;
					}
				});
			},
			session: (session) => session
		})(request);
		return denied ?? response;
	};
}
// src/hosted-authoring/mcp-review.ts
var headers = {
	"cache-control": "private, no-store, no-transform",
	"referrer-policy": "same-origin",
	"x-content-type-options": "nosniff"
};
var emptyResponse = (status) => new Response(null, {
	status,
	headers
});
function createHostedAuthoringReviewHandler(options) {
	const prefix = "/projects/" + encodeURIComponent(options.target.projectId) + "/mcp/reviews/";
	return async (request, env) => {
		const url = new URL(request.url);
		if (!url.pathname.startsWith(prefix)) return null;
		const id = url.pathname.slice(prefix.length);
		if (!/^[0-9a-f-]{36}$/.test(id) || env.AUTH_ORIGIN !== options.target.issuer) return emptyResponse(404);
		if (request.method !== "GET" && request.method !== "POST") return emptyResponse(405);
		if (request.headers.has("authorization")) return emptyResponse(403);
		try {
			return await options.console.withReview(request, env, options.target.projectId, "member", async ({ actor, sign }) => {
				const ledger = options.ledger;
				if (!ledger) return emptyResponse(503);
				const row = await ledger.read(id);
				const plan = row?.value;
				if (!row || plan?.id !== id || await fingerprint(plan.target) !== await fingerprint(options.target) || plan.digest !== await planDigest(plan)) return emptyResponse(404);
				const denied = () => request.method === "GET" ? options.console.reviewPage(request, env, {
					projectId: options.target.projectId,
					href: url.pathname,
					state: "denied",
					kind: "content",
					digest: "",
					client: "",
					environment: "",
					destination: "",
					counts: {},
					offset: 0,
					total: 0,
					rows: [],
					csrf: null
				}) : emptyResponse(403);
				if (plan.kind === "publish" && actor.role !== "admin" || !await options.permits(actor, structuredClone(plan))) return denied();
				const host = {
					...options,
					authorize: () => options.current(structuredClone(plan))
				};
				const auth = await access(host).catch(() => null);
				if (!auth || auth.binding !== plan.binding) return denied();
				const freshPlan = async () => {
					const snapshot = await capture(host, auth);
					if (snapshot.source !== plan.source) return false;
					return plan.kind !== "publish" || publicationCurrent({
						auth,
						options: host,
						read: async () => snapshot,
						recheck: async () => {
							await access(host);
						}
					}, plan).catch(() => false);
				};
				let state = plan.state;
				if (state === "pending" || state === "approved") {
					if (plan.expires <= Date.now()) state = "expired";
					else if (!await freshPlan()) state = "stale";
				}
				const binding = JSON.stringify([
					plan.id,
					plan.digest,
					row.version
				]);
				if (request.method === "POST") {
					if (state !== "pending") return emptyResponse(409);
					if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") return emptyResponse(415);
					return options.console.withReview(request, env, plan.target.projectId, plan.kind === "publish" ? "admin" : "member", async (session) => {
						const fresh = session.actor;
						const decision = await session.decision(binding);
						if (decision !== "approve" && decision !== "reject" || fresh.userId !== actor.userId || !await options.permits(fresh, structuredClone(plan)) || (await access(host)).binding !== plan.binding) return emptyResponse(403);
						if (!await freshPlan() || plan.expires <= Date.now() || !await ledger.write(id, row.version, {
							...plan,
							reviewer: fresh.userId,
							state: decision === "approve" ? "approved" : "rejected"
						}, plan.expires)) return emptyResponse(409);
						return new Response(null, {
							status: 303,
							headers: {
								...headers,
								location: url.pathname
							}
						});
					});
				}
				const offset = Number(url.searchParams.get("offset") ?? 0);
				if (!Number.isSafeInteger(offset) || offset < 0 || offset % 25 || offset && offset >= plan.diff.length) return emptyResponse(400);
				state = (await contentOutcome({
					auth,
					options: host
				}, plan))?.state ?? state;
				return options.console.reviewPage(request, env, {
					projectId: plan.target.projectId,
					href: url.pathname,
					kind: plan.kind,
					environment: plan.target.environment,
					destination: plan.destination,
					client: plan.clientId,
					state,
					digest: plan.digest,
					counts: plan.counts,
					offset,
					total: plan.diff.length,
					rows: plan.diff.slice(offset, offset + 25),
					csrf: state === "pending" ? await sign(binding) : null
				});
			});
		} catch {
			return emptyResponse(503);
		}
	};
}
// src/hosted-authoring/server.ts
var HOSTED_AUTHORING_DOMAINS = [
	"content",
	"mapping",
	"sitemap",
	"assets"
];
var json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		...headers
	}
});
var refuse = (status, code, message, extra = {}) => json(status, {
	code,
	message,
	...extra
});
function createHostedAuthoringServer(options) {
	const base = `/${options.basePath.replace(/^\/+|\/+$/g, "")}`;
	const adminPages = parseAdminPages(options.adminPages?.pages);
	const store = createD1HostedAuthoringStore(options.db, { domains: options.domains ?? HOSTED_AUTHORING_DOMAINS });
	const maxBody = options.maxBodyBytes ?? 16777216;
	let ready = null;
	const initialized = () => ready ??= (async () => {
		await store.initialize(options.seed);
		if (options.structure) await applyWorkspaceStructure(await TransactionalContentStore.fromRecords(authoringRecordTransactions(store, "content")), await options.structure());
	})().catch((error) => {
		ready = null;
		throw error;
	});
	const read = async (domain) => (await store.snapshot(domain)).records;
	const assets = options.bucket ? new HostedAssetStore({
		store,
		bucket: options.bucket
	}) : null;
	async function body(request, limit) {
		if (Number(request.headers.get("content-length") ?? "0") > limit) throw new HostedAuthoringError("invalid", `The request is larger than ${limit} bytes.`);
		const bytes = new Uint8Array(await request.arrayBuffer());
		if (bytes.length > limit) throw new HostedAuthoringError("invalid", `The request is larger than ${limit} bytes.`);
		return bytes;
	}
	async function jsonBody(request) {
		if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) throw new HostedAuthoringError("invalid", "Send JSON with Content-Type: application/json.");
		try {
			return JSON.parse(new TextDecoder().decode(await body(request, maxBody)));
		} catch (error) {
			if (error instanceof HostedAuthoringError) throw error;
			throw new HostedAuthoringError("invalid", "The request body is not valid JSON.");
		}
	}
	function failure(error) {
		if (error instanceof HostedAuthoringError) return refuse({
			conflict: 409,
			invalid: 400,
			"not-found": 404,
			incompatible: 503,
			failed: 503,
			"unsupported-capability": 422
		}[error.code], error.code, error.message);
		if (isHostedContentError(error)) return refuse(error.code === "baseline-conflict" || error.code === "revision-conflict" || error.code === "publication-busy" ? 409 : error.code === "forbidden" ? 403 : 422, error.code, error.message, error.diagnostics ? { diagnostics: error.diagnostics } : {});
		throw error;
	}
	async function route(request, path) {
		const method = request.method;
		const custom = path.length === 1 && path[0] === "admin-pages";
		const assetRoute = path[0] === "providers" && path[1] === "assets" && path.length === 2;
		const provider = !assetRoute && path[0] === "providers" && options.providers && path.length === 2;
		const action = custom && adminPages.length > 0 ? "read" : assetRoute ? hostedAssetAction(request.headers.get(HOSTED_ASSET_HEADERS.operation)) : provider ? hostedProviderAction(path[1], request.headers.get("x-zudo-composer-operation")) ?? "read" : path[0] === "publish" && path[1] === "apply" ? "publish" : method === "GET" || method === "HEAD" || path[0] === "publish" && path[1] === "plan" || path[0] === "pages" && path.length === 1 ? "read" : "write";
		const actor = await options.authorize(request, action);
		if (actor instanceof Response) return actor;
		if (!actor || typeof actor.actorId !== "string" || !actor.actorId) return refuse(403, "forbidden", "This account cannot use the authoring workspace.");
		if (custom) {
			if (!adminPages.length) return refuse(404, "not-found", "This workspace has no admin pages.");
			if (method !== "POST") return refuse(405, "invalid", "Send a page request with POST.");
			const result = await adminPageResponse(adminPages, options.adminPages?.service, request, await jsonBody(request), actor.actorId);
			return json(result.status, result.body);
		}
		await initialized();
		const [area, name, verb, ...rest] = path;
		if (assetRoute) return assets ? handleHostedAssetRequest(assets, request) : refuse(404, "not-found", "This workspace has no upload storage.");
		if (provider && options.providers) return handleHostedProviderRequest({
			...options.providers,
			domain: name,
			request,
			actorId: actor.actorId,
			store
		});
		if (area === "domains" && name && !rest.length) {
			if (method === "GET" && verb === void 0) return json(200, await store.snapshot(name));
			if (method === "GET" && verb === "head") return json(200, await store.head(name));
			if (method === "POST" && verb === "commit") return json(200, await store.commit(name, await jsonBody(request)));
		}
		if (area === "pages" && method === "POST" && !name && options.pages) {
			const page = hostedPageRequest(await jsonBody(request));
			return json(200, { html: await options.pages({
				...page,
				read
			}) });
		}
		if (area === "published-content" && method === "GET" && !name && options.providers) {
			const published = options.providers.readPublished ? await options.providers.readPublished() : null;
			if (!published) return json(200, { content: null });
			const { release, entries } = published;
			return json(200, new URL(request.url).searchParams.get("known") === release ? { release } : {
				release,
				content: [{
					id: WORKSPACE_CONTENT_PROVIDER_ID,
					entries
				}]
			});
		}
		if (area === "publish" && options.publish && method === "GET" && name === "access" && !verb) return json(200, { canPublish: !(await options.authorize(request, "publish") instanceof Response) });
		if (area === "publish" && options.publish && method === "POST" && !verb) {
			const publish = options.publish;
			const storage = typeof publish.storage === "function" ? await publish.storage() : publish.storage;
			const content = await workspaceContent(store);
			const { source, promoted } = promoteNewDrafts(await publish.source(read), await storage.readHead());
			const common = {
				storage,
				digest: publish.digest,
				...publish.validate ? { validate: publish.validate } : {},
				...publish.supersedeStoreDrafts ? { supersedeStoreDrafts: true } : {}
			};
			if (name === "plan") return json(200, await planComposerPublish(source, common));
			if (name === "apply") {
				const { digest } = await jsonBody(request);
				if (typeof digest !== "string" || !digest) return refuse(400, "invalid", "Applying needs the digest of the reviewed plan.");
				const result = await applyComposerPublish(source, digest, {
					...common,
					createId: publish.createId,
					now: publish.now,
					actorId: actor.actorId
				});
				if (result.status === "applied") await markWorkspaceEntriesPublished(content, promoted);
				return json(200, result);
			}
		}
		return refuse(404, "not-found", "No authoring route here.");
	}
	return {
		store,
		async handle(request) {
			const pathname = new URL(request.url).pathname;
			if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
			const path = pathname.slice(base.length).split("/").filter(Boolean);
			try {
				return await route(request, path);
			} catch (error) {
				return failure(error);
			}
		},
		async serveAsset(request) {
			const pathname = new URL(request.url).pathname;
			if (!assets || !pathname.startsWith("/uploaded-assets/")) return null;
			if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "invalid", "Uploads are read with GET.");
			try {
				const actor = await options.authorize(request, "read");
				if (actor instanceof Response) return actor;
				await initialized();
				return await assets.serve(pathname) ?? refuse(404, "not-found", "No upload at this address.");
			} catch (error) {
				return failure(error);
			}
		}
	};
}
export { AUTHORING_LEDGER_SCHEMA, AUTHORING_MAX_RECORD_BYTES, AUTHORING_SCHEMA_VERSION, AUTHORING_TABLE_DEFINITIONS, HOSTED_ASSET_HEADERS, HOSTED_AUTHORING_DOMAINS, HOSTED_PROVIDER_DOMAINS, HOSTED_PROVIDER_WRITES, HostedAssetStore, HostedAuthoringError, WORKSPACE_CONTENT_PROVIDER_ID, applyWorkspaceStructure, authoringRecordTransactions, contentRecordsFromHostedProvider, contentRecordsFromSeed, createD1AuthoringLedger, createD1HostedAuthoringStore, createHostedAuthoringMcpHandler, createHostedAuthoringMcpSession, createHostedAuthoringReviewHandler, createHostedAuthoringServer, createHostedSitePages, existingAuthoringWorkspace, handleHostedAssetRequest, hostedAssetAction, hostedAssetObjectKey, hostedPageRequest, hostedProviderAction, hostedProviderFromContentRecords, recordDigest };
