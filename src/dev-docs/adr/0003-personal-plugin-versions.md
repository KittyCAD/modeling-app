# Bundle private libraries and pin host contribution contracts

An installation keeps one plugin identity across updates. Two plugins can use
different versions of a library by bundling private code in their own snapshots.
ZDS does not resolve package dependencies or load another plugin's modules.

An author can label a release with `version`. The host uses `apiVersion` to
select the SDK and pins each contribution name to a specific contract major.
Add a new major for incompatible behavior. Keep the old adapter while its
API is supported. Never select the newest available adapter automatically.

Authors name shared capabilities with the provider ID and a descriptive
name such as `fasteners/catalog`. ZDS checks availability before activation
and compares declared interfaces before replacing a provider. Authors can
choose a different name when the meaning changes, for example when switching
from a parts catalog to a price list. A name alone grants no authority.
See [contributions and authority](0002-personal-contributions-and-authority.md).
