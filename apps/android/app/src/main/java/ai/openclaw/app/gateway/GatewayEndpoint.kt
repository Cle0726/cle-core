package ai.openclaw.app.gateway

/** Resolved gateway address and optional metadata discovered from Bonjour/manual entry. */
data class GatewayEndpoint(
  val stableId: String,
  val name: String,
  val host: String,
  val port: Int,
  val lanHost: String? = null,
  val tailnetDns: String? = null,
  val gatewayPort: Int? = null,
  val canvasPort: Int? = null,
  val tlsEnabled: Boolean = false,
  val tlsFingerprintSha256: String? = null,
) {
  /**
   * Link-service endpoints present a public CA certificate that rotates on its own. They use normal
   * certificate and host name validation; pinning would break the app at the next renewal.
   */
  val isLinked: Boolean
    get() = stableId.startsWith(LINKED_PREFIX)

  companion object {
    /** Builds a stable manual endpoint key that survives display-name changes. */
    fun manual(
      host: String,
      port: Int,
    ): GatewayEndpoint =
      GatewayEndpoint(
        stableId = "manual|${host.lowercase()}|$port",
        name = "$host:$port",
        host = host,
        port = port,
        tlsEnabled = false,
        tlsFingerprintSha256 = null,
      )

    private const val LINKED_PREFIX = "pinkie|"

    /**
     * Builds an endpoint for a computer behind the link service. Every computer shares one public
     * host, so identity (credentials, chat cache, headers) is keyed by the computer id instead.
     */
    fun linked(
      computerId: String,
      name: String,
      host: String,
      port: Int = 443,
    ): GatewayEndpoint =
      GatewayEndpoint(
        stableId = linkedStableId(computerId),
        name = name,
        host = host,
        port = port,
        tlsEnabled = true,
      )

    fun linkedStableId(computerId: String): String = LINKED_PREFIX + computerId
  }
}
