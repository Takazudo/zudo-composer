import "@lezer/markdown";
import { z } from "zod";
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
Object.freeze(Object.fromEntries(Object.entries(ASSET_KINDS).map(([mimeType, descriptor]) => [mimeType, descriptor.extension])));
Object.freeze(Object.fromEntries(Object.entries(ASSET_KINDS).map(([mimeType, descriptor]) => [descriptor.extension, mimeType])));
var extensionAlternation = [...new Set(Object.values(ASSET_KINDS).map(({ extension }) => extension))].map((extension) => extension.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
ASSET_TYPES.join(",");
/** Regex source for one checksum-derived file name, without anchors. */
var ASSET_CHECKSUM_FILE_NAME_SOURCE = `sha256-[a-f0-9]{64}\\.(?:${extensionAlternation})`;
/** Regex source for one checksum-derived asset URL, without anchors. */
var ASSET_CHECKSUM_URL_SOURCE = `/uploaded-assets/${ASSET_CHECKSUM_FILE_NAME_SOURCE}`;
new RegExp(`^${ASSET_CHECKSUM_FILE_NAME_SOURCE}$`);
new RegExp(`^${ASSET_CHECKSUM_URL_SOURCE}$`);
new RegExp(`^asset-${ASSET_CHECKSUM_FILE_NAME_SOURCE}$`);
/** @param {string} mimeType @returns {AssetKindDescriptor | undefined} */
function assetKindForMime(mimeType) {
	return ASSET_KINDS[mimeType];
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
// src/assets/model/types.ts
/** The upload ceiling used by the Assets transport and filesystem providers. */
var ASSET_MAX_BYTE_LENGTH = 26214400;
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
function fail$2(code, message, path, foundSchemaVersion) {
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
function exactKeys(value, keys) {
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
	if (!isCanonicalContentTimestamp(value.createdAt) || !isCanonicalContentTimestamp(value.updatedAt)) return fail$2("invalid-timestamp", "createdAt and updatedAt must be canonical ISO timestamps.");
	if (value.updatedAt < value.createdAt) return fail$2("invalid-timestamp-order", "updatedAt cannot precede createdAt.");
}
function validateField(value, index, depth = 0) {
	const path = `document.fields[${index}]`;
	if (!isPlainObject(value) || !validateSchema(value, FIELD_KEYS.filter((key) => key !== "kind"), depth)) return fail$2("invalid-field", "Field must contain exactly its canonical schema fields (maximum nesting 16).", path);
	if (!isSafeRecordId(value.id)) return fail$2("unsafe-id", "Field id must be a safe record id.", `${path}.id`);
	if (!isContentFieldKey(value.key)) return fail$2("invalid-field", "Field key must be lower-camel and 1-64 characters.", `${path}.key`);
	if (typeof value.label !== "string" || value.label.trim().length === 0) return fail$2("invalid-field", "Field label must be non-empty.", `${path}.label`);
	if (typeof value.required !== "boolean") return fail$2("invalid-field", "Field required must be boolean.", `${path}.required`);
	if (typeof value.kind !== "string" || !CONTENT_FIELD_KINDS.includes(value.kind)) return fail$2("invalid-field", "Field kind is unsupported.", `${path}.kind`);
	return {
		ok: true,
		value
	};
}
function validateContentModelRecord(value) {
	if (!isPlainObject(value) || !exactKeys(value, MODEL_RECORD_KEYS)) return fail$2("invalid-record", "Content model record must contain exactly its canonical envelope fields.");
	if (!isJsonSafe(value)) return fail$2("not-json-safe", "Content model record must be JSON-safe.");
	if (!isSafeRecordId(value.id)) return fail$2("unsafe-id", "Content model id must be a safe record id.", "id");
	const timestampFailure = validateEnvelopeTimestamps(value);
	if (timestampFailure) return timestampFailure;
	if (!isPlainObject(value.document) || !exactKeys(value.document, [...MODEL_DOCUMENT_KEYS, ...Object.hasOwn(value.document, "presentation") ? ["presentation"] : []])) return fail$2("malformed-document", "Content model document must contain exactly its canonical fields.");
	const document = value.document;
	if (typeof document.schemaVersion === "number" && document.schemaVersion > 1) return fail$2("future-schema", "Content model uses a newer schema version.", "document.schemaVersion", document.schemaVersion);
	if (document.schemaVersion !== 1) return fail$2("malformed-document", "Content model schema version is invalid.");
	if (!isSafeRecordId(document.id) || document.id !== value.id) return fail$2("id-mismatch", "Record id must match its safe document id.");
	if (typeof document.name !== "string" || document.name.trim().length === 0) return fail$2("malformed-document", "Content model name must be non-empty.", "document.name");
	if (typeof document.description !== "string") return fail$2("malformed-document", "Content model description must be a string.", "document.description");
	if (document.kind !== "collection" && document.kind !== "single") return fail$2("malformed-document", "Content model kind is invalid.", "document.kind");
	if (!Array.isArray(document.fields)) return fail$2("malformed-document", "Content model fields must be an array.", "document.fields");
	const ids = /* @__PURE__ */ new Set();
	const keys = /* @__PURE__ */ new Set();
	for (let index = 0; index < document.fields.length; index += 1) {
		const field = validateField(document.fields[index], index);
		if (!field.ok) return field;
		if (ids.has(field.value.id)) return fail$2("duplicate-field-id", `Duplicate field id "${field.value.id}".`);
		if (keys.has(field.value.key)) return fail$2("duplicate-field-key", `Duplicate field key "${field.value.key}".`);
		ids.add(field.value.id);
		keys.add(field.value.key);
	}
	if (document.presentation !== void 0 && !validatePresentation(document.presentation, ids)) return fail$2("malformed-document", "Presentation must use unique ids and existing field ids.", "document.presentation");
	return {
		ok: true,
		value
	};
}
function validateContentEntryRecord(value) {
	if (!isPlainObject(value) || !exactKeys(value, ENTRY_KEYS)) return fail$2("invalid-record", "Content Entry must contain exactly its canonical fields.");
	if (!isJsonSafe(value)) return fail$2("not-json-safe", "Content Entry must be JSON-safe.");
	if (typeof value.schemaVersion === "number" && value.schemaVersion > 1) return fail$2("future-schema", "Content Entry uses a newer schema version.", "schemaVersion", value.schemaVersion);
	if (value.schemaVersion !== 1) return fail$2("invalid-record", "Content Entry schema version is invalid.");
	if (!isSafeRecordId(value.id) || !isSafeRecordId(value.modelId)) return fail$2("unsafe-id", "Entry id and modelId must be safe record ids.");
	if (value.lifecycle !== "draft" && value.lifecycle !== "published") return fail$2("invalid-record", "Entry lifecycle must be draft or published.");
	if (!Number.isSafeInteger(value.generation) || value.generation < 0) return fail$2("invalid-record", "Entry generation must be a nonnegative safe integer.");
	const timestampFailure = validateEnvelopeTimestamps(value);
	if (timestampFailure) return timestampFailure;
	if (!isPlainObject(value.values)) return fail$2("invalid-value", "Entry values must be a plain object.", "values");
	for (const fieldId of Object.keys(value.values)) if (!isSafeRecordId(fieldId)) return fail$2("unsafe-id", "Entry value keys must be safe field ids.", `values.${fieldId}`);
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
	return isPlainObject(value) && exactKeys(value, ["providerId", "recordId"]) && typeof value.providerId === "string" && value.providerId.trim().length > 0 && isSafeRecordId(value.recordId);
}
function isEntryRef(value) {
	return isPlainObject(value) && exactKeys(value, [
		"providerId",
		"modelId",
		"recordId"
	]) && typeof value.providerId === "string" && value.providerId.trim().length > 0 && isSafeRecordId(value.recordId) && isSafeRecordId(value.modelId);
}
function isContentAssetUse(value) {
	if (!isPlainObject(value) || !isPlainObject(value.asset) || !(exactKeys(value.asset, ["providerId", "assetId"]) || exactKeys(value.asset, [
		"providerId",
		"assetId",
		"versionId"
	]) && typeof value.asset.versionId === "string" && /^[a-f0-9]{64}$/.test(value.asset.versionId)) || !isSafeRecordId(value.asset.providerId) || !isSafeRecordId(value.asset.assetId)) return false;
	switch (value.kind) {
		case "image": return exactKeys(value, [
			"kind",
			"asset",
			"alt",
			"decorative",
			"caption"
		]) && typeof value.alt === "string" && typeof value.decorative === "boolean" && typeof value.caption === "string" && (!value.decorative || value.alt === "");
		case "download": return exactKeys(value, [
			"kind",
			"asset",
			"label",
			"showSize",
			"showType"
		]) && typeof value.label === "string" && typeof value.showSize === "boolean" && typeof value.showType === "boolean";
		case "link": return exactKeys(value, [
			"kind",
			"asset",
			"label"
		]) && typeof value.label === "string";
		case "card": return exactKeys(value, [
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
		case "choice": return exactKeys(value, [...keys, "options"]) && Array.isArray(value.options) && value.options.length > 0 && value.options.every((option) => isPlainObject(option) && exactKeys(option, ["value", "label"]) && typeof option.value === "string" && option.value.trim().length > 0 && typeof option.label === "string" && option.label.trim().length > 0) && new Set(value.options.map((option) => option.value)).size === value.options.length;
		case "reference": return exactKeys(value, [...keys, "target"]) && isRef$1(value.target);
		case "reference-list": return exactKeys(value, [
			...keys,
			"target",
			"ordered"
		]) && isRef$1(value.target) && typeof value.ordered === "boolean";
		case "object": return exactKeys(value, [...keys, "fields"]) && Array.isArray(value.fields) && value.fields.every((field, index) => validateField(field, index, depth + 1).ok) && new Set(value.fields.map((field) => field.id)).size === value.fields.length && new Set(value.fields.map((field) => field.key)).size === value.fields.length;
		case "list": return exactKeys(value, [...keys, "item"]) && isPlainObject(value.item) && validateSchema(value.item, [], depth + 1);
		case "asset-use": return exactKeys(value, [...keys, "use"]) && [
			"image",
			"link",
			"card",
			"download"
		].includes(value.use);
		default: return exactKeys(value, keys) && typeof value.kind === "string" && CONTENT_FIELD_KINDS.includes(value.kind);
	}
}
function validatePresentation(value, fields) {
	if (!isPlainObject(value) || !exactKeys(value, [
		"groups",
		"views",
		"inverses"
	])) return false;
	for (const key of ["groups", "views"]) {
		const items = value[key];
		if (!Array.isArray(items) || !items.every((item) => isPlainObject(item) && exactKeys(item, [
			"id",
			"label",
			"fieldIds"
		]) && isSafeRecordId(item.id) && typeof item.label === "string" && item.label.trim() && Array.isArray(item.fieldIds) && item.fieldIds.every((id) => fields.has(id)) && new Set(item.fieldIds).size === item.fieldIds.length) || new Set(items.map((item) => item.id)).size !== items.length) return false;
	}
	return Array.isArray(value.inverses) && value.inverses.every((item) => isPlainObject(item) && exactKeys(item, [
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
var ref$1 = z.object({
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
var values = z.record(token, json$2);
var base = {
	operationKey: token,
	expected
};
z.discriminatedUnion("kind", [
	z.object({
		...base,
		kind: z.literal("set-fields"),
		entry: ref$1,
		values,
		clear: z.array(token).max(200)
	}).strict(),
	z.object({
		...base,
		kind: z.literal("create-entry"),
		collectionId: token,
		values,
		before: ref$1.nullable()
	}).strict(),
	z.object({
		...base,
		kind: z.literal("add-entry"),
		collectionId: token,
		entry: ref$1,
		before: ref$1.nullable()
	}).strict(),
	z.object({
		...base,
		kind: z.literal("reorder"),
		collectionId: token,
		entries: z.array(ref$1).max(1e3)
	}).strict(),
	z.object({
		...base,
		kind: z.literal("capture-snapshot")
	}).strict(),
	z.object({
		...base,
		kind: z.literal("begin-publication"),
		snapshotId: token
	}).strict(),
	z.object({
		...base,
		kind: z.literal("restore-revision"),
		entry: ref$1,
		revisionId: token
	}).strict(),
	z.object({
		...base,
		kind: z.literal("unpublish-entry"),
		entry: ref$1
	}).strict(),
	z.object({
		...base,
		kind: z.literal("remove-entry"),
		entry: ref$1
	}).strict(),
	z.object({
		...base,
		kind: z.literal("publish-entry"),
		entry: ref$1
	}).strict()
]);
var pageSchema = {
	cursor: token.optional(),
	limit: z.number().int().min(1).max(100).optional()
};
var perspective = z.enum(["working", "published"]);
var target = z.union([z.object({ revisionId: token }).strict(), z.object({ perspective }).strict()]);
z.object({
	perspective,
	providerId: token,
	modelId: token,
	...pageSchema
}).strict(), z.object({
	perspective,
	entry: ref$1
}).strict(), z.object({
	entry: ref$1,
	...pageSchema
}).strict(), z.object({
	entry: ref$1,
	from: target,
	to: target
}).strict(), z.object({
	entry: ref$1,
	values,
	clear: z.array(token).max(200),
	expected
}).strict();
var sameValue = (left, right) => left === void 0 || right === void 0 ? left === right : canonicalSerialize(left) === canonicalSerialize(right);
// src/hosted-content/sync.ts
/** The receipt actor for publishes; the receipt key is the approved plan digest, so a retried apply is recognized. */
var COMPOSER_PUBLISH_ACTOR = "composer-publish";
var copy = (value) => structuredClone(value);
function fail$1(code, message) {
	throw new HostedContentError(code, message);
}
var refKey = (ref) => `${ref.providerId}\u0000${ref.modelId}\u0000${ref.recordId}`;
var byKey = (left, right) => left < right ? -1 : left > right ? 1 : 0;
var label = (ref) => `${ref.providerId}/${ref.modelId}/${ref.recordId}`;
function entryMap(providers) {
	const map = /* @__PURE__ */ new Map();
	for (const provider of providers) for (const entry of provider.entries) {
		const ref = {
			providerId: provider.providerId,
			modelId: entry.modelId,
			recordId: entry.id
		};
		if (map.has(refKey(ref))) fail$1("invalid-request", `Entry ${label(ref)} appears twice.`);
		map.set(refKey(ref), {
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
	if (!source || typeof source !== "object" || !source.origin || typeof source.origin.kind !== "string" || typeof source.origin.id !== "string" || typeof source.origin.captureDigest !== "string" || typeof source.gitSha !== "string" || !source.gitSha || typeof source.definition !== "string" || !source.definition || !Array.isArray(source.providers)) fail$1("invalid-request", "A publish source needs its origin, gitSha, definition and complete providers.");
}
/** The store must hold only published content: no hosted drafts, pending lifecycle changes or running publication. */
async function assertNotDiverged(storage, head) {
	if (!sameValue(head.state.providers, head.baselineProviders)) {
		const working = entryMap(head.state.providers), published = entryMap(head.baselineProviders);
		const differing = [.../* @__PURE__ */ new Set([...working.keys(), ...published.keys()])].filter((key) => !sameValue(working.get(key)?.entry, published.get(key)?.entry));
		fail$1("baseline-conflict", `The store has ${differing.length} Entr${differing.length === 1 ? "y" : "ies"} edited there and never published (${differing.slice(0, 5).map((key) => label(working.get(key)?.ref ?? published.get(key).ref)).join(", ")}). Publishing from Composer never overwrites them; nothing was written.`);
	}
	if (head.state.lifecycleChanges?.length) fail$1("baseline-conflict", "The store has pending unpublish or remove changes made there; nothing was written.");
	if (head.activePublicationId) {
		const publication = await storage.readPublication(head.activePublicationId);
		if (publication && ![
			"integrated",
			"deployed",
			"failed",
			"conflict"
		].includes(publication.status)) fail$1("publication-busy", "A hosted publication is still running in the store; nothing was written.");
	}
}
async function plan(source, options, head) {
	await assertNotDiverged(options.storage, head);
	if (source.basedOn && !sameValue(source.basedOn, head.state.baseline)) fail$1("baseline-conflict", `The store moved since this workspace last published (store ${head.state.baseline.gitSha.slice(0, 12)}, workspace based on ${source.basedOn.gitSha.slice(0, 12)}); nothing was written.`);
	const graph = buildContentGraphIndex(source.providers.map((provider) => ({
		...provider,
		mutationToken: 0
	})));
	if (!graph.complete) fail$1("invalid-value", `The workspace content is not a complete, valid graph; nothing was written. ${graph.diagnostics.filter((issue) => issue.code !== "incomplete").map((issue) => `${issue.recordId}: ${issue.message}`).join(" ")}`.trim());
	try {
		await options.validate?.(copy(source.providers));
	} catch (error) {
		const incomplete = source.providers.flatMap((provider) => provider.entries.flatMap((entry) => {
			const model = provider.models.find((item) => item.id === entry.modelId);
			return model ? diagnoseContentEntryCompleteness(model, entry) : [];
		}));
		if (!incomplete.length) throw error;
		throw new HostedContentError("incomplete", incompleteEntriesMessage(`The host refused the content (${error instanceof Error ? error.message : String(error)}); nothing was written. Incomplete Entries:`, incomplete), incomplete);
	}
	const before = entryMap(head.baselineProviders), after = entryMap(source.providers);
	const entries = [];
	let unchanged = 0;
	for (const key of [.../* @__PURE__ */ new Set([...before.keys(), ...after.keys()])].sort(byKey)) {
		const previous = before.get(key), next = after.get(key), ref = (next ?? previous).ref;
		if (previous && next && sameValue(previous.entry, next.entry)) {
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
	const upToDate = contentDigest === head.state.baseline.contentDigest && source.definition === head.state.definition && sameValue(source.providers, head.baselineProviders);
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
	return plan(copy(source), options, copy(await options.storage.readHead()));
}
/**
* Applies a reviewed plan. The plan is recomputed from the current source and store; a different digest refuses
* (the workspace or the store changed since review). The commit is conditional on the planned head version and is
* never retried, so a write that lands in between refuses with nothing written. A retry after an unknown outcome
* is recognized by its receipt and reports `already-applied`.
*/
async function applyComposerPublish(source, approvedDigest, options) {
	assertSource(source);
	if (typeof approvedDigest !== "string" || !approvedDigest) fail$1("invalid-request", "Applying needs the digest of the reviewed plan.");
	const receipt = await options.storage.readReceipt(COMPOSER_PUBLISH_ACTOR, approvedDigest);
	if (receipt) return {
		status: "already-applied",
		digest: approvedDigest,
		state: stateIdentity(receipt.result.state),
		publishedBy: typeof receipt.result.publishedBy === "string" && receipt.result.publishedBy ? receipt.result.publishedBy : null
	};
	const head = copy(await options.storage.readHead());
	const current = await plan(copy(source), options, head);
	if (current.digest !== approvedDigest) fail$1("baseline-conflict", `The workspace or the store changed since review (plan ${current.digest.slice(0, 12)}, approved ${approvedDigest.slice(0, 12)}); plan and review again. Nothing was written.`);
	if (current.upToDate) return {
		status: "up-to-date",
		digest: approvedDigest,
		plan: current,
		state: stateIdentity(head.state)
	};
	const providers = copy(source.providers), createdAt = options.now(), revisionSource = options.source ?? "composer-publish";
	const before = entryMap(head.state.providers), revisions = [];
	for (const { entry: ref } of current.entries) {
		const next = entryMap(providers).get(refKey(ref))?.entry, previous = before.get(refKey(ref))?.entry;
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
	if (version === head.version) fail$1("configuration-required", "The host ID factory returned the current store version.");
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
	})) fail$1("baseline-conflict", "The store changed after planning; nothing was written. Plan and review again.");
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
		if (expectedToken(expected) !== snapshot.mutationToken) throw new EditorialError("revision-conflict", "Content changed; reload and review before reapplying.");
	}
	function candidate(entry, model, request) {
		const names = [...Object.keys(request.values), ...request.clear];
		if (new Set(names).size !== names.length) throw new EditorialError("invalid-request", "Fields may be named only once.");
		const values = structuredClone(entry.values);
		for (const fieldId of request.clear) delete values[fieldId];
		for (const [fieldId, value] of Object.entries(request.values)) values[fieldId] = structuredClone(value);
		const diagnostics = fieldDiagnostics(model, entry.values, values);
		if (diagnostics.length) throw new EditorialError("invalid-value", "The change does not match the Content model; nothing was written.", diagnostics);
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
			if (issues?.length) throw new EditorialError("invalid-value", "The host Content policy refused this change.", issues.map((issue) => ({
				fieldId: issue.fieldId,
				code: "invalid-value",
				message: issue.message
			})));
			return structuredClone({
				entry: request.entry,
				expected: request.expected,
				values,
				differences: editorialDifferences(found.model.document.fields, found.entry.values, values)
			});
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
				if (diagnostics.length) throw new EditorialError("restore-incompatible", "The revision cannot be restored under the current definition; nothing was written.", diagnostics);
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
function translate(error) {
	if (!(error instanceof ContentPersistenceError)) return error;
	return new EditorialError(error.code === "conflict" ? "revision-conflict" : error.code === "operation-key-reuse" ? "operation-key-reuse" : error.code === "not-found" ? "not-found" : error.code === "validation" || error.code === "field-in-use" || error.code === "reference-in-use" ? "invalid-value" : error.code === "unsupported-transaction" ? "forbidden" : "unavailable", error.message);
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
		const metaJson = snapshot.records.find((record) => record.id === CONTENT_META_RECORD_ID)?.json;
		if (metaJson === void 0) throw contentError(operation, "unsupported-version", "Content storage has no layout marker. Records are preserved; explicit recovery is required.");
		const meta = this.parse(operation, CONTENT_META_RECORD_ID, metaJson);
		if (!isPlainObject(meta) || Object.keys(meta).sort().join(",") !== META_KEYS.slice().sort().join(",") || !sameLayout$2(meta.layout) || !Number.isSafeInteger(meta.mutationToken) || meta.mutationToken < 0 || !Number.isSafeInteger(meta.activationGeneration) || meta.activationGeneration < 0) throw contentError(operation, "unsupported-version", "Content storage layout marker is missing or unsupported. Records are preserved; explicit recovery is required.");
		const models = [];
		const entries = [];
		const revisions = [];
		const receipts = /* @__PURE__ */ new Map();
		for (const record of snapshot.records) {
			if (record.id === "meta") continue;
			const raw = this.parse(operation, record.id, record.json);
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
			mutationToken: meta.mutationToken,
			activationGeneration: meta.activationGeneration,
			models: models.sort(compareById$2),
			entries: entries.sort(compareById$2),
			revisions: revisions.sort((a, b) => a.sequence - b.sequence || compareById$2(a, b)),
			receipts
		};
	}
	parse(operation, id, json) {
		try {
			return JSON.parse(json);
		} catch (cause) {
			throw contentError(operation, "blocked", `Content record "${id}" is not valid JSON. It was preserved; explicit recovery is required.`, cause);
		}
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
						const issues = await validateContentPolicy(this.validationPolicy, {
							providerId: this.provider.id,
							entry,
							model,
							previous: sameJson(priorModel, model) ? previous : void 0,
							purpose: publishing ? "publish" : "write"
						}, false);
						if (issues.length) throw contentError(operation, "validation", issues.map((issue) => `${this.provider.id}/${entry.modelId}/${entry.id}/${issue.fieldId}: ${issue.message}`).join("; "));
					}
					await this.validationPolicy?.assertCurrent?.();
				} catch (error) {
					if (error instanceof ContentPersistenceError) throw error;
					throw contentError(operation, "validation", error instanceof Error ? error.message : "Host Content validation failed.");
				}
				this.assertStoredKindsSurvive(before, proposed, operation);
				const next = {
					...proposed,
					entries: this.stampGenerations(before, proposed.entries, token, operation)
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
	* activation reconciliation, and every entry that actually changed carries
	* the new mutation token as its generation.
	*/
	stampGenerations(before, entries, token, operation) {
		const previous = new Map(before.entries.map((entry) => [entry.id, entry]));
		return entries.map((entry) => {
			const old = previous.get(entry.id);
			if (old && (old.modelId !== entry.modelId || old.createdAt !== entry.createdAt)) throw contentError(operation, "validation", "Entry identity and creation time are immutable.");
			if (operation !== "seed" && operation !== "reconcile-publication" && entry.lifecycle === "published" && old?.lifecycle !== "published") throw contentError(operation, "validation", "Saving cannot publish an entry; activation reconciliation is required.");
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
					if (!entries.find((entry) => entry.id === operation.id)) throw contentError("transact", "not-found", "Content Entry was not found.");
					entries = entries.map((entry) => entry.id === operation.id ? {
						...entry,
						lifecycle: "draft"
					} : entry);
					break;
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
				value: void 0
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
				"unpublish-entry"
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
// src/mapping/model/types.ts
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
function ref(value) {
	return isPlainObject(value) && exact(value, ["providerId", "recordId"]) && providerId(value.providerId) && isSafeRecordId(value.recordId);
}
function mode(value) {
	if (!isPlainObject(value) || typeof value.kind !== "string") return false;
	if (value.kind === "single") return exact(value, ["kind"]);
	if (value.kind !== "collection" || !exact(value, ["kind", "query"]) || !isPlainObject(value.query)) return false;
	const query = value.query;
	if (!exact(query, [
		"publication",
		"conditions",
		"sort",
		"pins",
		"limit"
	]) || !["published-only", "include-drafts"].includes(String(query.publication)) || !Number.isInteger(query.limit) || Number(query.limit) < 1 || Number(query.limit) > 1e3) return false;
	if (!Array.isArray(query.conditions) || !query.conditions.every((item) => isPlainObject(item) && isSafeRecordId(item.fieldId) && [
		"equals",
		"not-equals",
		"contains",
		"exists"
	].includes(String(item.operator)) && (item.operator === "exists" ? exact(item, ["fieldId", "operator"]) : exact(item, [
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
	return true;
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
		"asset-url",
		"asset-download",
		"reference-id",
		"route-link"
	].includes(value.kind)) return exact(value, ["kind"]);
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
	if (!ref(document.contentModel)) return fail("invalid-ref", "Content-model reference is malformed.", "document.contentModel");
	if (!ref(document.composition)) return fail("invalid-ref", "Composition reference is malformed.", "document.composition");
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
var randomToken = () => [...crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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
	return {
		domains,
		async initialize(seed) {
			if (await classify() === "current") {
				const heads = (await prepare("SELECT domain FROM authoring_head").all()).results ?? [];
				const missing = domains.filter((domain) => !heads.some((row) => row.domain === domain));
				if (missing.length === domains.length) throw new HostedAuthoringError("incompatible", "The authoring tables exist but hold no workspace; nothing was changed.");
				if (missing.length) throw new HostedAuthoringError("incompatible", `The authoring workspace has no ${missing.join(", ")} domain; it is never reseeded. Recover it from its own records.`);
				return "existing";
			}
			const records = await seed();
			const statements = TABLES.map(([, sql]) => prepare(sql));
			for (const domain of domains) {
				const list = records[domain] ?? [];
				if (new Set(list.map((record) => record.id)).size !== list.length) invalid(`The ${domain} seed names a record twice.`);
				statements.push(prepare("INSERT INTO authoring_head (domain, generation, token) VALUES (?, 0, ?)", domain, randomToken()));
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
		async commit(domain, change) {
			known(domain);
			if (typeof change?.expectedMutationToken !== "string" || !Array.isArray(change.upserts) || !Array.isArray(change.deletes)) invalid("A commit needs the expected token, upserts and deletes.");
			const ids = [...change.upserts.map((record) => record.id), ...change.deletes];
			if (new Set(ids).size !== ids.length) invalid("A commit names a record twice.");
			for (const record of change.upserts) assertAuthoringRecord(record);
			for (const id of change.deletes) if (typeof id !== "string" || !ID_PATTERN.test(id)) invalid("A deleted record needs a safe id.");
			const current = await readHead(domain);
			if (current.mutationToken !== change.expectedMutationToken) throw new HostedAuthoringError("conflict", "The workspace changed; nothing was written. Re-read and retry.");
			const token = randomToken();
			const statements = [prepare("UPDATE authoring_head SET generation = generation + 1, token = ? WHERE domain = ? AND token = ?", token, domain, change.expectedMutationToken), prepare("INSERT INTO authoring_guard (ok) SELECT NULL WHERE changes() <> 1")];
			for (const record of change.upserts) statements.push(prepare("INSERT INTO authoring_record (domain, id, json, digest) VALUES (?, ?, ?, ?) ON CONFLICT (domain, id) DO UPDATE SET json = excluded.json, digest = excluded.digest", domain, record.id, record.json, await recordDigest(record.json)));
			for (const id of change.deletes) statements.push(prepare("DELETE FROM authoring_record WHERE domain = ? AND id = ?", domain, id));
			await batch(statements);
			return {
				generation: current.generation + 1,
				mutationToken: token
			};
		}
	};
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
var RECORD_OPERATIONS = {
	list: (store) => store.list(),
	"read-all": (store) => store.readAll(),
	snapshot: (store) => store.snapshot(),
	get: (store, payload) => store.get(field(payload, "id")),
	initialize: (store) => store.initialize()
};
var EDITORIAL_OPERATIONS = [
	"editorial-read",
	"editorial-fields",
	"editorial-revisions",
	"editorial-revision",
	"editorial-compare",
	"editorial-validate",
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
	"editorial-restore"
]);
var OPERATIONS = {
	content: /* @__PURE__ */ new Set([...Object.keys(CONTENT_OPERATIONS), ...EDITORIAL_OPERATIONS]),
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
var json$1 = (status, body) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store"
	}
});
var STATUS = {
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
		return json$1(STATUS[wireCode] ?? 500, {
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
		return json$1(STATUS[code] ?? 503, {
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
		const records = authoringRecordTransactions(input.store, HOSTED_PROVIDER_DOMAINS[domain]);
		let result;
		if (domain === "content") {
			const store = await TransactionalContentStore.fromRecords(records, void 0, provenance);
			result = EDITORIAL_OPERATIONS.includes(operation) ? await editorial(store, operation, payload, provenance, input.readPublished) : await CONTENT_OPERATIONS[operation](store, payload);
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
function renameProvider(value, from, to) {
	if (Array.isArray(value)) return value.map((item) => renameProvider(item, from, to));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "providerId" && item === from ? to : renameProvider(item, from, to)]));
}
/** The Content domain records of a new workspace seeded from one hosted provider, e.g. the store's published baseline. */
async function contentRecordsFromHostedProvider(provider) {
	return contentRecordsFromSeed(renameProvider({
		models: provider.models,
		entries: provider.entries
	}, provider.providerId, WORKSPACE_CONTENT_PROVIDER_ID));
}
/** The workspace's current models and Entries as one hosted provider, ready for `planComposerPublish`. */
async function hostedProviderFromContentRecords(records, providerId) {
	const snapshot = await (await TransactionalContentStore.fromRecords(memoryRecords(records))).readAll();
	const { models, entries } = renameProvider({
		models: snapshot.models,
		entries: snapshot.entries
	}, WORKSPACE_CONTENT_PROVIDER_ID, providerId);
	return {
		providerId,
		models: structuredClone(models),
		entries: structuredClone(entries)
	};
}
// src/hosted-authoring/server.ts
var HOSTED_AUTHORING_DOMAINS = [
	"content",
	"mapping",
	"sitemap",
	"assets"
];
var ASSET_KEY = /^[0-9a-f]{64}$/;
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
	const store = createD1HostedAuthoringStore(options.db, { domains: options.domains ?? HOSTED_AUTHORING_DOMAINS });
	const maxBody = options.maxBodyBytes ?? 16777216;
	let ready = null;
	const initialized = () => ready ??= store.initialize(options.seed).catch((error) => {
		ready = null;
		throw error;
	});
	const read = async (domain) => (await store.snapshot(domain)).records;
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
			failed: 503
		}[error.code], error.code, error.message);
		if (error instanceof HostedContentError) return refuse(error.code === "baseline-conflict" || error.code === "revision-conflict" || error.code === "publication-busy" ? 409 : error.code === "forbidden" ? 403 : 422, error.code, error.message, error.diagnostics ? { diagnostics: error.diagnostics } : {});
		throw error;
	}
	async function route(request, path) {
		const method = request.method;
		const provider = path[0] === "providers" && options.providers && path.length === 2;
		const action = provider ? hostedProviderAction(path[1], request.headers.get("x-zudo-composer-operation")) ?? "read" : path[0] === "publish" && path[1] === "apply" ? "publish" : method === "GET" || method === "HEAD" || path[0] === "publish" && path[1] === "plan" ? "read" : "write";
		const actor = await options.authorize(request, action);
		if (actor instanceof Response) return actor;
		if (!actor || typeof actor.actorId !== "string" || !actor.actorId) return refuse(403, "forbidden", "This account cannot use the authoring workspace.");
		await initialized();
		const [area, name, verb, ...rest] = path;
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
		if (area === "preview" && method === "GET" && options.preview) {
			let route;
			try {
				route = `/${path.slice(1).map(decodeURIComponent).join("/")}`;
			} catch {
				return refuse(400, "invalid", "The preview path is not valid.");
			}
			return options.preview({
				route,
				request,
				read
			});
		}
		if (area === "publish" && options.publish && method === "POST" && !verb) {
			const publish = options.publish;
			const source = await publish.source(read);
			const common = {
				storage: typeof publish.storage === "function" ? await publish.storage() : publish.storage,
				digest: publish.digest,
				...publish.validate ? { validate: publish.validate } : {}
			};
			if (name === "plan") return json(200, await planComposerPublish(source, common));
			if (name === "apply") {
				const { digest } = await jsonBody(request);
				if (typeof digest !== "string" || !digest) return refuse(400, "invalid", "Applying needs the digest of the reviewed plan.");
				return json(200, await applyComposerPublish(source, digest, {
					...common,
					createId: publish.createId,
					now: publish.now,
					actorId: actor.actorId
				}));
			}
		}
		if (area === "assets" && options.bucket) {
			if (method === "POST" && !name) {
				if (request.headers.get("x-composer-upload") !== "1") return refuse(400, "invalid", "Uploads need the X-Composer-Upload: 1 header.");
				const bytes = await body(request, ASSET_MAX_BYTE_LENGTH);
				const kind = bytes.length ? sniffAsset(bytes, request.headers.get("content-type") ?? void 0) : void 0;
				if (!kind) return refuse(415, "unsupported", "The file is empty or not a supported image or document type.");
				const checksum = [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
				if (!await options.bucket.head(`assets/${checksum}`)) await options.bucket.put(`assets/${checksum}`, bytes, {
					httpMetadata: { contentType: kind.mimeType },
					sha256: checksum
				});
				return json(200, {
					checksum,
					byteLength: bytes.length,
					mimeType: kind.mimeType
				});
			}
			if (method === "GET" && name && ASSET_KEY.test(name) && !verb) {
				const object = await options.bucket.get(`assets/${name}`);
				if (!object?.body) return refuse(404, "not-found", "No upload has these bytes.");
				const contentType = object.httpMetadata?.contentType ?? "application/octet-stream";
				return new Response(object.body, { headers: {
					"content-type": contentType,
					"cache-control": "private, max-age=31536000, immutable",
					"x-content-type-options": "nosniff",
					"content-security-policy": "default-src 'none'; sandbox",
					...contentType.startsWith("image/") ? {} : { "content-disposition": "attachment" },
					etag: `"${name}"`
				} });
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
		}
	};
}
export { AUTHORING_MAX_RECORD_BYTES, AUTHORING_SCHEMA_VERSION, AUTHORING_TABLE_DEFINITIONS, HOSTED_AUTHORING_DOMAINS, HOSTED_PROVIDER_DOMAINS, HOSTED_PROVIDER_WRITES, HostedAuthoringError, WORKSPACE_CONTENT_PROVIDER_ID, authoringRecordTransactions, contentRecordsFromHostedProvider, contentRecordsFromSeed, createD1HostedAuthoringStore, createHostedAuthoringServer, hostedProviderAction, hostedProviderFromContentRecords, recordDigest };
