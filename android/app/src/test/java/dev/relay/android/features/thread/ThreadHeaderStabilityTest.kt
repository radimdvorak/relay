package dev.relay.android.features.thread

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.relay.android.features.diagnostics.ScrollDiagnostics
import dev.relay.android.features.diagnostics.ThreadMeasurements
import dev.relay.android.features.thread.scroll.StableGeometryState
import dev.relay.android.remote.model.AgentActivity
import dev.relay.android.remote.model.AgentTrace
import dev.relay.android.remote.model.ChatMessage
import dev.relay.android.ui.theme.RelayTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [36])
class ThreadHeaderStabilityTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun thinkingHeaderLeavesNoBlankGapAboveAnswerWhileReading() {
        val list = LazyListState()
        val geometry = StableGeometryState()
        val messageState = MessageViewState()
        val created = System.currentTimeMillis() - 8_000L
        var message by mutableStateOf(
            ChatMessage("m1", "assistant", "", "streaming", created, "antigravity", 1, trace = emptyList()),
        )
        compose.setContent {
            val context = LocalContext.current
            val measurements = remember { ThreadMeasurements(ScrollDiagnostics.of(context).trace("test", null, null)) }
            val callbacks = remember { MessageCallbacks(onOpenFile = { _, _ -> }) }
            val failures = remember { FailureState() }
            RelayTheme {
                CompositionLocalProvider(LocalReadingBack provides true) {
                    LazyColumn(Modifier.height(600.dp), list) {
                        item("m1:header") {
                            ThreadRowView(
                                "t", ThreadMessageRow.Content(message, MessageSection.Header), null, 0,
                                callbacks, failures, messageState, geometry, holding = true,
                                measurements, null, {},
                            )
                        }
                        items(30) { Box(Modifier.fillMaxWidth().height(100.dp)) }
                    }
                }
            }
        }
        fun headerSize() = compose.runOnIdle { list.layoutInfo.visibleItemsInfo.first { it.key == "m1:header" }.size }
        fun scrollTo(index: Int) = compose.runOnIdle { list.requestScrollToItem(index) }

        val thinkingHeight = headerSize()

        // Once answer text arrives, the thinking placeholder step goes away without leaving blank space.
        compose.runOnIdle { message = message.copy(body = "Here is the output.", version = 2) }
        val writingHeight = headerSize()
        assertTrue("header drops thinking step ($writingHeight < $thinkingHeight)", writingHeight < thinkingHeight)

        // Finishing with no tool calls while reading keeps the single-line "Thought" row at the same height.
        compose.runOnIdle { message = message.copy(status = "complete", ended = created + 8_000L, version = 3) }
        assertEquals("no jump when finishing while reading", writingHeight, headerSize())
        compose.onNodeWithText("Thought").assertIsDisplayed()

        // Scrolling off screen and back drops the held "Thought" line, leaving only the agent label.
        scrollTo(25)
        scrollTo(0)
        val settledHeight = headerSize()
        assertTrue("label-only header after revisit ($settledHeight < $writingHeight)", settledHeight < writingHeight)
    }

    @Test
    fun toolRunStaysUngroupedWhenTurnFinishesWhileReading() {
        val list = LazyListState()
        val geometry = StableGeometryState()
        val messageState = MessageViewState()
        val created = System.currentTimeMillis() - 12_000L
        val calls = listOf(
            AgentTrace("activity", "a1", activity = AgentActivity("a1", "read", "Read A.kt", "complete")),
            AgentTrace("activity", "a2", activity = AgentActivity("a2", "read", "Read B.kt", "complete")),
            AgentTrace("activity", "a3", activity = AgentActivity("a3", "read", "Read C.kt", "complete")),
        )
        var message by mutableStateOf(
            ChatMessage("m2", "assistant", "Done.", "streaming", created, "claude", 1, trace = calls),
        )
        compose.setContent {
            val context = LocalContext.current
            val measurements = remember { ThreadMeasurements(ScrollDiagnostics.of(context).trace("test", null, null)) }
            val callbacks = remember { MessageCallbacks(onOpenFile = { _, _ -> }) }
            val failures = remember { FailureState() }
            RelayTheme {
                CompositionLocalProvider(LocalReadingBack provides true) {
                    LazyColumn(Modifier.height(600.dp), list) {
                        item("m2:header") {
                            ThreadRowView(
                                "t", ThreadMessageRow.Content(message, MessageSection.Header), null, 0,
                                callbacks, failures, messageState, geometry, holding = true,
                                measurements, null, {},
                            )
                        }
                        items(30) { Box(Modifier.fillMaxWidth().height(100.dp)) }
                    }
                }
            }
        }
        fun headerSize() = compose.runOnIdle { list.layoutInfo.visibleItemsInfo.first { it.key == "m2:header" }.size }
        fun scrollTo(index: Int) = compose.runOnIdle { list.requestScrollToItem(index) }

        val liveHeight = headerSize()

        compose.runOnIdle { message = message.copy(status = "complete", ended = created + 12_000L, version = 2) }
        assertEquals("held trace keeps tool rows ungrouped", liveHeight, headerSize())

        scrollTo(25)
        scrollTo(0)
        assertTrue("revisit folds trace cleanly", headerSize() < liveHeight)
    }
}
