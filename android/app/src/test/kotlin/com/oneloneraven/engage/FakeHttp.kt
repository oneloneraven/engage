package com.oneloneraven.engage

/** Answers from a list, in order, and remembers what was asked. */
class FakeHttp(
    private val answers: MutableList<(Request) -> Reply>,
) : Http {
    val asked = mutableListOf<Request>()

    constructor(vararg answers: (Request) -> Reply) : this(answers.toMutableList())

    override fun send(request: Request): Reply {
        synchronized(this) {
            asked += request
            return answers.removeFirst()(request)
        }
    }
}

fun reply(
    status: Int,
    body: String = "",
    vararg headers: Pair<String, String>,
) = Reply(status, headers.toMap(), body.byteInputStream())
