# Bundle private libraries and pin host contribution contracts

An installation keeps one plugin identity across updates. Two plugins can use
different versions of a library by bundling private code in their own snapshots.
ZDS does not resolve package dependencies or load another plugin's modules.

An author can label a release with `version`. The host uses `apiVersion` to
select the SDK and pins each contribution name to a specific contract major.
Add a new major for incompatible behavior. Keep the old adapter while its
API is supported. Never select the newest available adapter automatically.
