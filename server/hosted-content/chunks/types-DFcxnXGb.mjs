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
export { HostedContentError as t };
