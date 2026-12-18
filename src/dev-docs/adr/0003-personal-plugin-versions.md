# Bundle private libraries and version shared plugin interfaces

An installation keeps one plugin identity across updates. Two plugins can use
different versions of a library by bundling private code in their own snapshots.
ZDS does not resolve package dependencies or load another plugin's modules.

An author can label a release with `version`. The host uses `apiVersion` to
select the SDK and pins each contribution name to a specific contract major.
Add a new major for incompatible behavior. Keep the old adapter while its
API is supported. Never select the newest available adapter automatically.

Apply the same rule to shared plugin capabilities. One provider can offer
several interface majors. Resolve exact contracts before activation and flag
broken consumers before replacing a provider. Any future call between runtimes
needs a host adapter and a separate authority check. See [contributions and
authority](0002-personal-contributions-and-authority.md).
